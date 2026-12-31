//! Great Tit simulator page: a fully 3D, browser-playable bird game set in Bern.
//!
//! Architecture: the engine (Three.js + 3D Tiles, physics, audio, HUD) lives in
//! `game-src/` and is bundled into `assets/game/bird_game.js`. This component only
//! hosts it: it mounts the engine into a container, shows the start / pause / settings
//! overlays, and talks to it through the narrow `window.BirdGame` interface
//! (mount, start, pause, setSettings, toggleCamera, dispose). Per-frame state never
//! goes through Dioxus signals.
use dioxus::prelude::*;
use serde_json::{json, Value};

const GAME_JS: Asset = asset!("/assets/game/bird_game.js");
// The "city pack" (terrain, buildings, trees, bridges, streets) built by game-src/tools/build-city.mjs.
const CITY_JSON: Asset = asset!("/assets/game/city/city.json");
const CITY_BIN: Asset = asset!("/assets/game/city/city.bin.gz");
/// Editable placement of the birdhouse (see docs/game.md). Embedded at build time.
const BIRDHOUSE_CONFIG: &str = include_str!("../../assets/game/birdhouse_config.json");

const KEY_ACTIONS: [(&str, &str); 11] = [
    ("forward", "Flap forward (with flap) / dive / hop"),
    ("back", "Flap back (with flap) / brake / hop"),
    ("left", "Flap left (with flap) / steer / hop"),
    ("right", "Flap right (with flap) / steer / hop"),
    ("flap", "Flap up (hold, 1 s at most) / take off"),
    ("turbo", "Turbo (after eating a worm; both Shift keys)"),
    ("sing", "Sing"),
    ("interact", "Land, perch, enter, rest"),
    ("catchFood", "Catch food"),
    ("camera", "Switch camera"),
    ("marker", "Birdhouse marker"),
];

fn key_label(code: &str) -> String {
    code.trim_start_matches("Key")
        .trim_start_matches("Digit")
        .replace("ShiftLeft", "Shift")
        .replace("ShiftRight", "Shift")
        .replace("ControlLeft", "Ctrl")
        .to_string()
}

fn push_settings(patch: Value) {
    let _ = document::eval(&format!(
        "window.BirdGame && window.BirdGame.setSettings({});",
        patch
    ));
}

#[component]
pub fn Game() -> Element {
    // "loading" | "ready" | "playing" | "paused" | "error"
    let mut phase = use_signal(|| "loading".to_string());
    let mut settings = use_signal(|| Value::Null);
    let mut delivered = use_signal(|| 0u64);
    let mut error = use_signal(|| None::<String>);
    let mut test_env = use_signal(|| false);
    let mut rebinding = use_signal(|| None::<String>);
    let mut started_once = use_signal(|| false);
    let mut touch = use_signal(|| false);

    use_effect(move || {
        spawn(async move {
            let src = serde_json::to_string(&GAME_JS.to_string()).unwrap_or_default();
            let city = json!({ "json": CITY_JSON.to_string(), "bin": CITY_BIN.to_string() });
            let js = format!(
                r#"
                const cfg = {cfg};
                const src = {src};
                const cityUrls = {city};
                const send = (event, payload) => {{ try {{ dioxus.send({{ event, payload }}); }} catch (e) {{}} }};
                try {{
                    if (!window.BirdGame) {{
                        await new Promise((resolve, reject) => {{
                            const s = document.createElement('script');
                            s.src = src;
                            s.onload = resolve;
                            s.onerror = () => reject(new Error('Could not load the game bundle'));
                            document.head.appendChild(s);
                        }});
                    }}
                    const host = document.getElementById('birdgame-host');
                    if (!host) return;
                    window.BirdGame.mount(host, {{
                        birdhouseConfig: cfg,
                        cityUrls,
                        dev: new URLSearchParams(location.search).has('dev'),
                        emit: send,
                    }});
                }} catch (e) {{
                    send('error', {{ message: String(e && e.message || e) }});
                }}
                // keep this script (and the message channel) alive until the page is left
                await new Promise(resolve => {{ window.__birdgameStop = resolve; }});
                "#,
                cfg = BIRDHOUSE_CONFIG,
                src = src,
                city = city
            );
            let mut eval = document::eval(&js);
            while let Ok(msg) = eval.recv::<Value>().await {
                let event = msg.get("event").and_then(|v| v.as_str()).unwrap_or("");
                let payload = msg.get("payload").cloned().unwrap_or(Value::Null);
                match event {
                    "ready" => {
                        test_env.set(payload.get("testEnvironment").and_then(|v| v.as_bool()).unwrap_or(false));
                        touch.set(payload.get("touch").and_then(|v| v.as_bool()).unwrap_or(false));
                        phase.set("ready".into());
                    }
                    "resumed" => {
                        started_once.set(true);
                        phase.set("playing".into());
                    }
                    "paused" => phase.set("paused".into()),
                    "settings" => {
                        if let Some(s) = payload.get("settings") {
                            settings.set(s.clone());
                        }
                    }
                    "stats" => {
                        if let Some(d) = payload.get("delivered").and_then(|v| v.as_u64()) {
                            if d != delivered() {
                                delivered.set(d);
                            }
                        }
                    }
                    "error" => {
                        error.set(payload.get("message").and_then(|v| v.as_str()).map(String::from));
                        phase.set("error".into());
                    }
                    _ => {}
                }
            }
        });
    });

    // Release WebGL resources, audio, listeners and animation frames when leaving the page.
    use_drop(|| {
        let _ = document::eval(
            "try { window.BirdGame && window.BirdGame.dispose(); } catch (e) {} if (window.__birdgameStop) { window.__birdgameStop(); window.__birdgameStop = null; }",
        );
    });

    let s = settings();
    let num = |k: &str, d: f64| s.get(k).and_then(|v| v.as_f64()).unwrap_or(d);
    let flag = |k: &str, d: bool| s.get(k).and_then(|v| v.as_bool()).unwrap_or(d);
    let text = |k: &str, d: &str| s.get(k).and_then(|v| v.as_str()).unwrap_or(d).to_string();
    let key_of = |action: &str| {
        s.get("keys")
            .and_then(|k| k.get(action))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string()
    };
    let current_phase = phase();
    let show_overlay = current_phase == "ready" || current_phase == "paused";
    let can_start = current_phase == "ready" || current_phase == "paused";

    rsx! {
        div {
            id: "birdgame-shell",
            style: "position:relative;width:100%;height:calc(100vh - 54px);height:calc(100dvh - 54px);min-height:240px;background:#0b1118;overflow:hidden;touch-action:none;",
            // The engine owns everything inside this node (canvas, HUD). Dioxus never renders into it.
            div { id: "birdgame-host", style: "position:absolute;inset:0;" }

            if current_phase == "error" {
                div { style: "{OVERLAY_CSS}",
                    div { style: "{PANEL_CSS}",
                        h2 { style: "margin:0 0 8px;font-size:22px;", "The game could not start" }
                        p { style: "margin:0;opacity:.85;", "{error().unwrap_or_default()}" }
                        p { style: "margin:12px 0 0;opacity:.7;font-size:13px;",
                            "A WebGL2-capable browser (current Chrome, Edge, Firefox or Safari) is required."
                        }
                    }
                }
            }

            if show_overlay {
                div { style: "{OVERLAY_CSS}",
                    div { style: "{PANEL_CSS}",
                        h1 { style: "margin:0 0 4px;font-size:28px;font-weight:600;", "Great Tit – Bern" }
                        p { style: "margin:0 0 12px;opacity:.8;font-size:14px;",
                            "You are a great tit living in a birdhouse on the Gesellschaftsstrasse. Find worms and insects, bring them home."
                        }
                        if test_env() {
                            p { style: "margin:0 0 12px;padding:6px 10px;border-radius:8px;background:#a15c00;font-size:13px;",
                                "Test environment: real geodata could not be loaded, this is not Bern."
                            }
                        }
                        div { style: "display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px;",
                            button {
                                style: "{BTN_PRIMARY}",
                                disabled: !can_start,
                                onclick: move |_| {
                                    let _ = document::eval("window.BirdGame && window.BirdGame.start();");
                                },
                                if started_once() { "Resume" } else if touch() { "Tap to fly" } else { "Click to fly" }
                            }
                            button {
                                style: "{BTN}",
                                onclick: move |_| {
                                    let _ = document::eval("window.BirdGame && window.BirdGame.toggleCamera();");
                                },
                                if text("cameraMode", "third") == "first" { "Camera: first person" } else { "Camera: third person" }
                            }
                            button {
                                style: "{BTN}",
                                onclick: move |_| {
                                    let _ = document::eval(
                                        "const el = document.getElementById('birdgame-shell'); if (document.fullscreenElement) { document.exitFullscreen(); } else { el.requestFullscreen && el.requestFullscreen(); }",
                                    );
                                },
                                "Fullscreen"
                            }
                        }
                        p { style: "margin:0 0 14px;font-size:13px;opacity:.9;",
                            "Delivered to the nest so far: "
                            b { "{delivered}" }
                        }

                        if touch() {
                            p { style: "margin:0 0 14px;padding:8px 10px;border-radius:8px;background:rgba(255,255,255,.08);font-size:13px;line-height:1.45;",
                                b { "Touch controls: " }
                                "put your left thumb down anywhere on the left side and the stick appears under it. "
                                "Hold Flap to fly up (a second at most, then the wings recharge); push the stick forward at the same time to flap forward. "
                                "In the air, stick left / right turns; forward without Flap dives, back glides. On the ground the stick hops. "
                                "Land, Food, Turbo and Sing are buttons; drag on the right side to look around. The game fills the screen until you pause. Landscape works best."
                            }
                        }
                        div { style: "display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px;",
                            div {
                                h3 { style: "{H3}", "Controls" }
                                table { style: "font-size:13px;border-collapse:collapse;width:100%;",
                                    for (action, label) in KEY_ACTIONS.iter() {
                                        tr { key: "{action}",
                                            td { style: "padding:2px 6px 2px 0;opacity:.85;", "{label}" }
                                            td { style: "padding:2px 0;text-align:right;",
                                                button {
                                                    style: "min-width:64px;padding:2px 8px;border-radius:6px;border:1px solid rgba(255,255,255,.3);background:rgba(255,255,255,.08);color:#fff;cursor:pointer;",
                                                    title: "Click, then press the new key",
                                                    onclick: {
                                                        let action = action.to_string();
                                                        move |_| {
                                                            let action = action.clone();
                                                            rebinding.set(Some(action.clone()));
                                                            spawn(async move {
                                                                let mut ev = document::eval(
                                                                    r#"
                                                                    const code = await new Promise(res => {
                                                                        const h = e => { e.preventDefault(); e.stopPropagation(); document.removeEventListener('keydown', h, true); res(e.code); };
                                                                        document.addEventListener('keydown', h, true);
                                                                    });
                                                                    dioxus.send(code);
                                                                    "#,
                                                                );
                                                                if let Ok(code) = ev.recv::<String>().await {
                                                                    if code != "Escape" {
                                                                        let current = settings();
                                                                        let mut keys = current.get("keys").cloned().unwrap_or(json!({}));
                                                                        keys[action.as_str()] = json!(code);
                                                                        push_settings(json!({ "keys": keys }));
                                                                    }
                                                                }
                                                                rebinding.set(None);
                                                            });
                                                        }
                                                    },
                                                    if rebinding().as_deref() == Some(*action) { "press key…" } else { "{key_label(&key_of(action))}" }
                                                }
                                            }
                                        }
                                    }
                                }
                                p { style: "margin:8px 0 0;font-size:12px;opacity:.7;",
                                    "Mouse: steer and look · Mouse wheel: chase-camera distance · Esc: pause (releases the mouse). "
                                    "Flapping lasts a second at most, then the bird coasts a second while the wings recharge; only turbo flaps on and on. "
                                    "Hold forward in the birdhouse while facing the hole to fly out; fly slowly at the entrance to go in."
                                }
                                button {
                                    style: "{BTN} margin-top:8px;font-size:12px;",
                                    onclick: move |_| {
                                        let _ = document::eval("window.BirdGame && window.BirdGame.resetKeys();");
                                    },
                                    "Reset keys"
                                }
                            }
                            div {
                                h3 { style: "{H3}", "Settings" }
                                {slider("Mouse sensitivity", "mouseSensitivity", 0.2, 3.0, 0.05, num("mouseSensitivity", 1.0))}
                                {slider("Field of view", "fov", 60.0, 110.0, 1.0, num("fov", 80.0))}
                                {slider("Volume", "volume", 0.0, 1.0, 0.05, num("volume", 0.6))}
                                {slider("Chase camera distance (m)", "thirdPersonDistance", 0.25, 3.0, 0.05, num("thirdPersonDistance", 0.7))}
                                label { style: "{ROW}",
                                    span { "Graphics quality" }
                                    select {
                                        style: "{SELECT}",
                                        value: "{text(\"quality\", \"medium\")}",
                                        onchange: move |e| push_settings(json!({ "quality": e.value() })),
                                        option { value: "low", "Low" }
                                        option { value: "medium", "Medium" }
                                        option { value: "high", "High" }
                                    }
                                }
                                label { style: "{ROW}",
                                    span { "Time of day" }
                                    select {
                                        style: "{SELECT}",
                                        value: "{text(\"timeOfDay\", \"real\")}",
                                        onchange: move |e| {
                                            let v = e.value();
                                            let val = if v == "real" { json!("real") } else { json!(v.parse::<f64>().unwrap_or(12.0)) };
                                            push_settings(json!({ "timeOfDay": val }));
                                        },
                                        option { value: "real", "Real time (Bern)" }
                                        option { value: "7", "Morning (07:00)" }
                                        option { value: "12", "Noon (12:00)" }
                                        option { value: "17", "Afternoon (17:00)" }
                                        option { value: "21", "Night (21:00)" }
                                    }
                                }
                                label { style: "{ROW}",
                                    span { "Trees" }
                                    select {
                                        style: "{SELECT}",
                                        value: "{text(\"season\", \"auto\")}",
                                        onchange: move |e| push_settings(json!({ "season": e.value() })),
                                        option { value: "auto", "Season by date" }
                                        option { value: "summer", "Leafy (summer)" }
                                        option { value: "winter", "Bare (winter)" }
                                    }
                                }
                                {toggle("Assisted flight", "assistedFlight", flag("assistedFlight", true))}
                                {toggle("Invert mouse Y", "invertY", flag("invertY", false))}
                                {toggle("Show HUD", "hud", flag("hud", true))}
                                {toggle("Show minimap", "minimap", flag("minimap", true))}
                                {toggle("Birdhouse marker (H)", "showMarker", flag("showMarker", true))}
                                {toggle("Start inside the birdhouse", "startInBirdhouse", flag("startInBirdhouse", true))}
                            }
                        }
                        p { style: "margin:14px 0 0;font-size:11px;opacity:.6;",
                            "Geodata: © swisstopo (swissALTI3D, swissBUILDINGS3D, swissSURFACE3D LiDAR, SWISSIMAGE roof colours), Open Government Data · Streets, parks, bridges, trees: © OpenStreetMap contributors (ODbL) · Great tit model: Animundo (animundo.app), CC BY 4.0 · RABe 523 train model: hotdoghans (Sketchfab), CC BY 4.0."
                        }
                    }
                }
            }
        }
    }
}

// The panel is centred with `margin:auto`, not `align-items:center`: on a phone it is taller than the screen, and flex centring then
// pushed its top (the title and the start button) above the overlay, where no scrolling reaches it. Auto margins centre it when it
// fits and start it at the top when it does not.
const OVERLAY_CSS: &str = "position:absolute;inset:0;display:flex;align-items:flex-start;justify-content:center;background:rgba(6,10,16,.72);backdrop-filter:blur(4px);z-index:20;overflow:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:12px;";
const PANEL_CSS: &str = "margin:auto;max-width:820px;width:100%;background:rgba(18,26,36,.92);color:#fff;border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:clamp(14px,3vw,22px) clamp(14px,3.4vw,26px);font-family:system-ui,-apple-system,Segoe UI,sans-serif;";
const BTN_PRIMARY: &str = "padding:10px 22px;border-radius:10px;border:0;background:#e9c52b;color:#1b1b1b;font-weight:700;font-size:15px;cursor:pointer;";
const BTN: &str = "padding:10px 16px;border-radius:10px;border:1px solid rgba(255,255,255,.3);background:rgba(255,255,255,.08);color:#fff;font-size:14px;cursor:pointer;";
const H3: &str = "margin:0 0 8px;font-size:15px;font-weight:600;";
const ROW: &str = "display:flex;justify-content:space-between;align-items:center;gap:12px;margin:6px 0;font-size:13px;";
const SELECT: &str = "background:#1d2a38;color:#fff;border:1px solid rgba(255,255,255,.25);border-radius:6px;padding:3px 6px;";

fn slider(label: &'static str, key: &'static str, min: f64, max: f64, step: f64, value: f64) -> Element {
    rsx! {
        label { style: "{ROW}",
            span { "{label}" }
            input {
                r#type: "range",
                min: "{min}",
                max: "{max}",
                step: "{step}",
                value: "{value}",
                style: "width:150px;",
                oninput: move |e| {
                    if let Ok(v) = e.value().parse::<f64>() {
                        push_settings(json!({ key: v }));
                    }
                },
            }
        }
    }
}

fn toggle(label: &'static str, key: &'static str, value: bool) -> Element {
    rsx! {
        label { style: "{ROW}",
            span { "{label}" }
            input {
                r#type: "checkbox",
                checked: value,
                onchange: move |e| push_settings(json!({ key: e.checked() })),
            }
        }
    }
}
