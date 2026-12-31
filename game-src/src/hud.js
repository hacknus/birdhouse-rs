// Minimal in-game HUD (plain DOM + one 2D canvas). Per-frame state never goes through Dioxus.
import { lonLatToTile } from './geo.js';

const CSS = `
.bgm-root{position:absolute;inset:0;pointer-events:none;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.8);user-select:none}
.bgm-root *{box-sizing:border-box}
.bgm-tl{position:absolute;left:14px;top:12px;font-size:14px;line-height:1.5;background:rgba(10,16,24,.38);padding:8px 12px;border-radius:10px;backdrop-filter:blur(3px)}
.bgm-tl b{font-weight:600}
.bgm-bar{width:120px;height:6px;background:rgba(255,255,255,.2);border-radius:3px;margin-top:4px;overflow:hidden}
.bgm-bar>i{display:block;height:100%;background:linear-gradient(90deg,#e9c52b,#9fd13b);width:100%}
.bgm-bar.wing>i{background:linear-gradient(90deg,#5aa9e6,#9fe0ff);transition:width .1s linear}
.bgm-bar.turbo>i{background:linear-gradient(90deg,#ff7a1a,#ffd23f)}
.bgm-bar.beat{height:4px}
.bgm-bar.beat>i{background:#dff6ff}
.bgm-bar.beat.rec>i{background:#8b97a3}
.bgm-tl .rec-l{opacity:.75;font-size:12px}
.bgm-tr{position:absolute;right:14px;top:12px;width:156px;height:156px;border-radius:50%;overflow:hidden;border:2px solid rgba(255,255,255,.55);background:#233;box-shadow:0 2px 10px rgba(0,0,0,.4)}
.bgm-tr canvas{width:100%;height:100%;display:block}
.bgm-north{position:absolute;right:14px;top:12px;width:156px;text-align:center;font-weight:700;font-size:12px;margin-top:-1px}
.bgm-inst{position:absolute;right:14px;top:176px;width:156px;font-size:13px;line-height:1.35;background:rgba(10,16,24,.38);padding:6px 10px;border-radius:10px;backdrop-filter:blur(3px)}
.bgm-root.nomap .bgm-inst{top:12px}
.bgm-inst>div{display:flex;justify-content:space-between;gap:6px}
.bgm-inst b{font-weight:600;font-variant-numeric:tabular-nums}
.bgm-inst .sub{opacity:.72;font-size:11px;justify-content:flex-end;font-variant-numeric:tabular-nums}
.bgm-home{position:absolute;left:14px;bottom:14px;display:flex;align-items:center;gap:10px;background:rgba(10,16,24,.38);padding:8px 12px;border-radius:10px;font-size:14px}
.bgm-arrow{width:30px;height:30px;transition:transform .08s linear}
.bgm-hint{position:absolute;left:50%;bottom:64px;transform:translateX(-50%);font-size:15px;background:rgba(10,16,24,.5);padding:6px 14px;border-radius:999px;opacity:0;transition:opacity .2s}
.bgm-toast{position:absolute;left:50%;top:22%;transform:translateX(-50%);font-size:22px;font-weight:600;opacity:0;transition:opacity .35s;text-align:center}
.bgm-cross{position:absolute;left:50%;top:50%;width:6px;height:6px;margin:-3px;border-radius:50%;background:rgba(255,255,255,.6);display:none}
.bgm-load{position:absolute;inset:0;background:radial-gradient(ellipse at center,#1d2b3a,#0b1118);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;pointer-events:auto;text-align:center;padding:20px;transition:opacity .6s}
.bgm-load h2{font-size:26px;margin:0}
.bgm-load p{margin:0;font-size:14px;opacity:.85;max-width:560px}
.bgm-spin{width:36px;height:36px;border:4px solid rgba(255,255,255,.25);border-top-color:#e9c52b;border-radius:50%;animation:bgmspin 1s linear infinite}
@keyframes bgmspin{to{transform:rotate(360deg)}}
.bgm-test{position:absolute;left:50%;top:10px;transform:translateX(-50%);background:#a15c00;color:#fff;font-weight:600;font-size:13px;padding:6px 14px;border-radius:8px;display:none;text-align:center;max-width:70%}
.bgm-attr{position:absolute;right:10px;bottom:6px;font-size:10px;opacity:.7;max-width:60%;text-align:right}
.bgm-root.touch .bgm-key{display:none}
.bgm-root.touch .bgm-tl{left:8px;top:6px;font-size:11px;line-height:1.35;padding:5px 8px}
.bgm-root.touch .bgm-bar{width:84px;height:5px;margin-top:2px}
.bgm-root.touch .bgm-tr,.bgm-root.touch .bgm-north{right:8px;top:6px;width:112px}
.bgm-root.touch .bgm-tr{height:112px}
.bgm-root.touch .bgm-inst{right:8px;top:124px;width:112px;font-size:11px;padding:4px 7px}
.bgm-root.touch .bgm-inst .sub{font-size:9px}
.bgm-root.touch.nomap .bgm-inst{top:6px}
.bgm-root.touch .bgm-home{left:8px;bottom:160px;font-size:12px;padding:5px 8px;gap:6px}
.bgm-root.touch .bgm-arrow{width:22px;height:22px}
.bgm-root.touch .bgm-hint{top:8px;bottom:auto;font-size:12px;max-width:calc(100% - 360px);white-space:normal;text-align:center;border-radius:12px;padding:4px 10px}
.bgm-root.touch .bgm-toast{font-size:17px;top:30%}
.bgm-root.touch .bgm-attr{right:auto;left:50%;transform:translateX(-50%);bottom:2px;font-size:7px;max-width:calc(100% - 470px);text-align:center;opacity:.6}
@media (orientation:portrait){
	.bgm-root.touch .bgm-hint{top:auto;bottom:240px;max-width:88%}
	.bgm-root.touch .bgm-attr{max-width:90%;bottom:auto;top:calc(100% - 22px);left:50%}
	.bgm-root.touch .bgm-home{bottom:auto;top:150px}
}
.bgm-dev{position:absolute;left:14px;top:120px;font-size:11px;opacity:.85;background:rgba(0,0,0,.35);padding:4px 8px;border-radius:6px;display:none;white-space:pre}
`;

export class Hud {

	constructor( container, { frame, houseLatLon, attribution } ) {

		this.container = container;
		this.frame = frame;
		this.house = houseLatLon;
		const style = document.createElement( 'style' );
		style.textContent = CSS;
		this.style = style;
		document.head.appendChild( style );

		const root = this.root = document.createElement( 'div' );
		root.className = 'bgm-root';
		root.innerHTML = `
			<div class="bgm-test"></div>
			<div class="bgm-tl"><div><b data-k="cam">Third-person</b> <span class="bgm-key" style="opacity:.7">(C)</span></div>
				<div>Food carried: <b data-k="carry">0</b>/3 &nbsp; Delivered: <b data-k="deliv">0</b></div>
				<div>Energy<div class="bgm-bar"><i data-k="energy"></i></div></div>
				<div>Wing power<div class="bgm-bar wing"><i data-k="wing"></i></div></div>
				<div>Wingbeats <span class="rec-l" data-k="beatl"></span><div class="bgm-bar beat" data-k="beatbar"><i data-k="beat"></i></div></div>
				<div data-k="turborow" style="display:none">Turbo <b data-k="turbos"></b><div class="bgm-bar turbo"><i data-k="turbo"></i></div></div></div>
			<div class="bgm-tr"><canvas width="312" height="312"></canvas></div>
			<div class="bgm-north">N</div>
			<div class="bgm-inst"><div><span>Altitude</span><b data-k="agl">–</b></div><div class="sub" data-k="asl"></div>
				<div><span>Speed</span><b data-k="spd">–</b></div><div class="sub" data-k="vs"></div></div>
			<div class="bgm-home"><svg class="bgm-arrow" viewBox="0 0 30 30"><path d="M15 2 L26 26 L15 20 L4 26 Z" fill="#ffd84a" stroke="#000" stroke-opacity=".5"/></svg>
				<div><div>Home <b data-k="dist">–</b></div></div></div>
			<div class="bgm-cross"></div>
			<div class="bgm-hint"></div>
			<div class="bgm-toast"></div>
			<div class="bgm-dev"></div>
			<div class="bgm-attr">${attribution || ''}</div>
			<div class="bgm-load"><div class="bgm-spin"></div><h2>Loading Bern…</h2><p data-k="loadmsg">Streaming swisstopo 3D terrain, buildings and trees around the birdhouse.</p></div>`;
		container.appendChild( root );
		this.q = k => root.querySelector( `[data-k="${k}"]` );
		this.els = {
			hint: root.querySelector( '.bgm-hint' ), toast: root.querySelector( '.bgm-toast' ), load: root.querySelector( '.bgm-load' ),
			test: root.querySelector( '.bgm-test' ), tl: root.querySelector( '.bgm-tl' ), tr: root.querySelector( '.bgm-tr' ),
			north: root.querySelector( '.bgm-north' ), inst: root.querySelector( '.bgm-inst' ), home: root.querySelector( '.bgm-home' ), arrow: root.querySelector( '.bgm-arrow' ),
			cross: root.querySelector( '.bgm-cross' ), dev: root.querySelector( '.bgm-dev' ),
		};
		this.canvas = this.els.tr.querySelector( 'canvas' );
		this.g = this.canvas.getContext( '2d' );
		this.toastTimer = null;
		this.tiles = new Map();
		this.mapZoom = 16;
		this._last = 0;
		this.visible = true;
		this.minimapVisible = true;

	}

	setVisible( hud, minimap ) {

		this.visible = hud;
		this.minimapVisible = minimap;
		for ( const k of [ 'tl', 'home' ] ) this.els[ k ].style.display = hud ? '' : 'none';
		this.els.hint.style.display = hud ? '' : 'none';
		this.els.tr.style.display = this.els.north.style.display = ( hud && minimap ) ? '' : 'none';
		this.els.inst.style.display = hud ? '' : 'none';
		this.root.classList.toggle( 'nomap', ! minimap );

	}

	/** compact layout around the touch controls */
	setTouch( on ) {

		this.root.classList.toggle( 'touch', on );

	}

	setLoading( msg, done = false ) {

		if ( msg ) this.q( 'loadmsg' ).textContent = msg;
		if ( done ) {

			this.els.load.style.opacity = '0';
			setTimeout( () => {

				this.els.load.style.display = 'none';

			}, 650 );

		}

	}

	showLoading() {

		this.els.load.style.display = 'flex';
		this.els.load.style.opacity = '1';

	}

	setTestBanner( text ) {

		this.els.test.style.display = text ? 'block' : 'none';
		this.els.test.textContent = text || '';

	}

	toast( msg, ms = 2200 ) {

		const t = this.els.toast;
		t.textContent = msg;
		t.style.opacity = '1';
		clearTimeout( this.toastTimer );
		this.toastTimer = setTimeout( () => {

			t.style.opacity = '0';

		}, ms );

	}

	setCrosshair( on ) {

		this.els.cross.style.display = on ? 'block' : 'none';

	}

	devInfo( text ) {

		this.els.dev.style.display = text ? 'block' : 'none';
		this.els.dev.textContent = text || '';

	}

	_tile( z, x, y ) {

		const key = `${z}/${x}/${y}`;
		let t = this.tiles.get( key );
		if ( ! t ) {

			const img = new Image();
			img.crossOrigin = 'anonymous';
			t = { img, ok: false };
			img.onload = () => {

				t.ok = true;

			};
			img.src = `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/${key}.jpeg`;
			this.tiles.set( key, t );

		}
		return t;

	}

	/** state: { carry, delivered, energy, camMode, playerPos, headingYaw, housePos, hint, altitude } */
	update( s, now ) {

		if ( ! this.visible ) return;
		if ( now - this._last < 80 ) return;
		this._last = now;
		this.q( 'cam' ).textContent = s.camMode === 'first' ? 'First-person' : 'Third-person';
		this.q( 'carry' ).textContent = s.carry;
		this.q( 'deliv' ).textContent = s.delivered;
		this.q( 'energy' ).style.width = `${Math.round( s.energy * 100 )}%`;
		this.q( 'wing' ).style.width = `${Math.round( ( s.stamina ?? 1 ) * 100 )}%`;
		// the one-second wingbeat charge: drains while flapping, refills while coasting
		this.q( 'beat' ).style.width = `${Math.round( ( s.flapCharge ?? 1 ) * 100 )}%`;
		const rec = !! s.flapLocked;
		this.q( 'beatbar' ).classList.toggle( 'rec', rec );
		this.q( 'beatl' ).textContent = s.turboOn ? '(turbo)' : rec ? '(recharging)' : '';
		const tb = s.turbo || 0;
		this.q( 'turborow' ).style.display = tb > 0 ? '' : 'none';
		if ( tb > 0 ) {

			this.q( 'turbo' ).style.width = `${Math.min( 100, tb / 20 * 100 ).toFixed( 0 )}%`;
			this.q( 'turbos' ).textContent = `${Math.ceil( tb )} s`;

		}
		const dx = s.housePos.x - s.playerPos.x, dz = s.housePos.z - s.playerPos.z;
		const dist = Math.hypot( dx, dz, s.housePos.y - s.playerPos.y );
		this.q( 'dist' ).textContent = dist < 100 ? `${dist.toFixed( 0 )} m` : `${( dist / 1000 ).toFixed( 2 )} km`;
		// flight instruments under the map: height above the ground below and above sea level (LN02), airspeed, climb / sink
		const agl = s.agl ?? ( s.playerPos.y - s.groundY );
		this.q( 'agl' ).textContent = `${agl < 10 ? Math.max( 0, agl ).toFixed( 1 ) : agl.toFixed( 0 )} m`;
		this.q( 'asl' ).textContent = s.asl === undefined ? '' : `${s.asl.toFixed( 0 )} m above sea level`;
		const kmh = ( s.speed || 0 ) * 3.6;
		this.q( 'spd' ).textContent = `${kmh.toFixed( 0 )} km/h`;
		const vs = s.vSpeed || 0;
		this.q( 'vs' ).textContent = Math.abs( vs ) < 0.15 ? 'level' : `${vs > 0 ? '↑ climbing' : '↓ sinking'} ${Math.abs( vs ).toFixed( 1 )} m/s`;
		// arrow: angle between the view heading and the bearing to the house
		const bearing = Math.atan2( dx, - dz ); // clockwise from north
		const head = - s.headingYaw; // yaw 0 = north, counter-clockwise positive -> clockwise heading
		this.els.arrow.style.transform = `rotate(${( ( bearing - head ) * 180 / Math.PI ).toFixed( 1 )}deg)`;
		this.els.hint.style.opacity = s.hint ? '1' : '0';
		if ( s.hint ) this.els.hint.textContent = s.hint;
		if ( this.minimapVisible ) this._drawMap( s );

	}

	_drawMap( s ) {

		const g = this.g, W = this.canvas.width, H = this.canvas.height;
		g.fillStyle = '#26323a';
		g.fillRect( 0, 0, W, H );
		const geo = this.frame.localToGeodetic( s.playerPos );
		const z = this.mapZoom;
		const c = lonLatToTile( geo.lon, geo.lat, z );
		const scale = 2; // canvas pixels per map pixel (retina)
		const tx0 = Math.floor( c.x ), ty0 = Math.floor( c.y );
		for ( let ox = - 2; ox <= 2; ox ++ ) {

			for ( let oy = - 2; oy <= 2; oy ++ ) {

				const t = this._tile( z, tx0 + ox, ty0 + oy );
				if ( ! t.ok ) continue;
				const px = W / 2 + ( tx0 + ox - c.x ) * 256 * scale;
				const py = H / 2 + ( ty0 + oy - c.y ) * 256 * scale;
				g.drawImage( t.img, px, py, 256 * scale, 256 * scale );

			}

		}
		// birdhouse marker
		const hp = lonLatToTile( this.house.lon, this.house.lat, z );
		const hx = W / 2 + ( hp.x - c.x ) * 256 * scale, hy = H / 2 + ( hp.y - c.y ) * 256 * scale;
		g.save();
		g.translate( Math.max( 12, Math.min( W - 12, hx ) ), Math.max( 12, Math.min( H - 12, hy ) ) );
		g.fillStyle = '#ffd84a';
		g.strokeStyle = '#000';
		g.lineWidth = 2;
		g.beginPath();
		g.moveTo( 0, - 11 ); g.lineTo( 10, - 2 ); g.lineTo( 10, 9 ); g.lineTo( - 10, 9 ); g.lineTo( - 10, - 2 ); g.closePath();
		g.fill(); g.stroke();
		g.restore();
		// player arrow (north is up)
		g.save();
		g.translate( W / 2, H / 2 );
		g.rotate( - s.headingYaw );
		g.fillStyle = '#ff5a3c';
		g.strokeStyle = '#fff';
		g.lineWidth = 2;
		g.beginPath();
		g.moveTo( 0, - 14 ); g.lineTo( 9, 10 ); g.lineTo( 0, 5 ); g.lineTo( - 9, 10 ); g.closePath();
		g.fill(); g.stroke();
		g.restore();

	}

	dispose() {

		clearTimeout( this.toastTimer );
		this.root.remove();
		this.style.remove();
		this.tiles.clear();

	}

}
