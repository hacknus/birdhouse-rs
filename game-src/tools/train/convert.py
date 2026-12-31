# RABe 523 (hotdoghans, Sketchfab, CC BY 4.0) -> a light game asset: two car meshes ('end', 'mid'), interior removed, each material
# part decimated on its own, colours baked into a face-corner colour attribute, uniform scale to the real width (2.88 m), y up,
# origin between the car's two pivots (bogie / joints) at rail top, the car's front towards +Z (glTF).
import bpy, bmesh, sys, mathutils, math, json
args = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = args[0], args[1]
RATIO = float(args[2]) if len(args) > 2 else 0.25
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
SCALE = 2.88 / 1.53
ZRAIL = -1.138
NOSE_Y = 2.89
# pivots along the Blender y axis (front of the train at +y): cab bogie, joint 1, joint 2
P_CAB, P_J1, P_J2 = 1.0, -8.36, -17.92
CARS = {
    'end': (['Triebwagen1_0', 'Windows1_4', 'Cylinder_7'], P_CAB, P_J1, -0.247),
    'mid': (['Wagon_2', 'Windows2_5'], P_J1, P_J2, -0.247),
}
DROP_MATS = {'Material.002'}
DROP_PARENTS = {'DriverSeat_1'}
part_ratio = {'Black': RATIO * 0.7, 'White': RATIO, 'material': RATIO, 'gray': RATIO * 1.2, 'Yellow': min(1, RATIO * 2), 'Blue': 1.0}

def base_color(mat):
    b = mat.node_tree.nodes.get('Principled BSDF')
    return list(b.inputs['Base Color'].default_value)[:3]

def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)

info = {}
for car, (parents, pf, pr, xc) in CARS.items():
    parts = []
    for o in list(bpy.data.objects):
        if o.type != 'MESH' or not o.parent: continue
        if o.parent.name in DROP_PARENTS: continue
        if o.parent.name not in parents: continue
        m = o.data.materials[0] if o.data.materials else None
        if m and m.name in DROP_MATS: continue
        parts.append(o)
    built = []
    before = 0
    for o in parts:
        m = o.data.materials[0]
        before += tris(o)
        # a single-user copy in world space
        n = o.copy(); n.data = o.data.copy(); bpy.context.scene.collection.objects.link(n)
        n.parent = None; n.matrix_world = o.matrix_world.copy()
        bpy.ops.object.select_all(action='DESELECT'); n.select_set(True); bpy.context.view_layer.objects.active = n
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        bm = bmesh.new(); bm.from_mesh(n.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0015)
        bm.to_mesh(n.data); bm.free()
        r = part_ratio.get(m.name, RATIO * 1.3)
        if m.name.startswith('Material.00'): r = RATIO * 1.5  # windows
        if r < 0.999 and tris(n) > 150:
            # flat areas first (exact), then collapse to the budget
            d = n.modifiers.new('plan', 'DECIMATE'); d.decimate_type = 'DISSOLVE'; d.angle_limit = math.radians(1.0)
            bpy.ops.object.modifier_apply(modifier='plan')
            want = max(60, int(tris(o) * r))
            if tris(n) > want:
                d = n.modifiers.new('col', 'DECIMATE'); d.decimate_type = 'COLLAPSE'; d.ratio = want / max(1, tris(n)); d.use_collapse_triangulate = True
                bpy.ops.object.modifier_apply(modifier='col')
        bpy.ops.object.modifier_add(type='TRIANGULATE'); bpy.ops.object.modifier_apply(modifier=n.modifiers[-1].name)
        col = base_color(m)
        ca = n.data.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
        for i in range(len(ca.data)): ca.data[i].color = (*col, 1.0)
        n.data.materials.clear()
        built.append(n)
    bpy.ops.object.select_all(action='DESELECT')
    for n in built: n.select_set(True)
    bpy.context.view_layer.objects.active = built[0]
    bpy.ops.object.join()
    j = bpy.context.view_layer.objects.active
    j.name = car; j.data.name = car
    # into the car frame: origin between the pivots at rail top, x centred; scale; front (+y) -> -y so that glTF +Z is the front
    yc = (pf + pr) / 2
    T = mathutils.Matrix.Rotation(math.pi, 4, 'Z') @ mathutils.Matrix.Scale(SCALE, 4) @ mathutils.Matrix.Translation((-xc, -yc, -ZRAIL))
    j.data.transform(T)
    j.matrix_world = mathutils.Matrix.Identity(4)
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35))
    mat = bpy.data.materials.new('train_' + car); mat.use_nodes = True
    nt = mat.node_tree; bsdf = nt.nodes['Principled BSDF']; vc = nt.nodes.new('ShaderNodeVertexColor'); vc.layer_name = 'Col'
    nt.links.new(vc.outputs['Color'], bsdf.inputs['Base Color']); bsdf.inputs['Roughness'].default_value = 0.5
    j.data.materials.append(mat)
    bb = [mathutils.Vector(c) for c in j.bound_box]
    info[car] = {'tris_before': before, 'tris': tris(j), 'pivot_half': round((pf - pr) / 2 * SCALE, 3),
                 'min': [round(min(v[i] for v in bb), 3) for i in range(3)], 'max': [round(max(v[i] for v in bb), 3) for i in range(3)]}
# delete everything but the two cars
for o in list(bpy.data.objects):
    if o.name not in CARS: bpy.data.objects.remove(o, do_unlink=True)
bpy.ops.object.select_all(action='SELECT')
kw = dict(filepath=OUT, export_format='GLB', use_selection=True, export_apply=True, export_yup=True, export_normals=True, export_texcoords=False, export_materials='EXPORT', export_extras=False, export_cameras=False, export_lights=False, export_animations=False)
try:
    bpy.ops.export_scene.gltf(**kw, export_vertex_color='ACTIVE')
except TypeError as e:
    print('fallback export', e); bpy.ops.export_scene.gltf(**kw, export_colors=True)
info['scale'] = SCALE
info['nose_from_front_pivot'] = round((NOSE_Y - P_CAB) * SCALE, 3)
print('INFO', json.dumps(info))
