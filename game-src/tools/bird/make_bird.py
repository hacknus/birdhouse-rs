# Builds the great tit mesh in Blender (headless):
#   blender -b --factory-startup --python tools/bird/make_bird.py -- ORIGINAL.glb OUT.glb
# then  node tools/bird/merge_bird.mjs ORIGINAL.glb OUT.glb src/models/great_tit.glb
#
# The armature, its bind pose and the six clips are those of "Great tit" by Animundo (CC BY 4.0, the original src/models/great_tit.glb);
# this script replaces only the mesh. Coordinates: Blender, bind pose: forward -Y, up +Z, the bird's left +X, metres, the feet on z = 0.
# In the bind pose the body, head, legs and tail are already in the perched pose of the game; only the wings differ (bind = spread, as
# in flight; perched = folded by the wing bones, which also scale them to about 0.59 x 0.70).
#
#  body and head  a signed distance field (tilted ellipsoids joined with a smooth minimum), polygonised with surface nets, decimated
#                 symmetrically, unwrapped, and painted into a 1024 px texture from anatomical regions: glossy black cap, bib, collar and
#                 the centre stripe of the breast, white cheeks, pale nape spot, yellow breast and flanks, olive mantle, blue-grey rump,
#                 white vent, overlapping-feather shading
#  bill, eyes     a short conical bill; glossy eyes set into the head surface
#  wings          feather cards (coverts with the white wing bar, primaries, secondaries, tertials, alula) with an alpha-tested feather
#                 texture; the cards hold the spread wing, and a shape key "folded" lays them along the flank for the perched pose
#                 (the game blends it with the wing spread)
#  tail           twelve feathers, the outer pair with white outer webs, under- and uppertail coverts
#  legs           tarsi, four toes and claws, where the original's feet were (the game's stance constants stay valid)
# Weights: head / body blended over the neck, a little tail weight on the rump, everything else rigid to its bone.
import bpy, bmesh, math, sys, random
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

args = sys.argv[ sys.argv.index( '--' ) + 1: ]
ORIG, OUT = args[ 0 ], args[ 1 ]
TEX_BODY, TEX_FEATHER = OUT.replace( '.glb', '_body.jpg' ), OUT.replace( '.glb', '_feathers.png' )  # previews; the GLB gets WebP

bpy.ops.wm.read_factory_settings( use_empty = True )
bpy.ops.import_scene.gltf( filepath = ORIG )
sc = bpy.context.scene
rig = next( o for o in bpy.data.objects if o.type == 'ARMATURE' )
for o in list( bpy.data.objects ):
	if o.type == 'MESH': bpy.data.objects.remove( o )
BONES = [ b.name for b in rig.data.bones ]

# ------------------------------------------------------------------------------------------------ the perched wing transform
# The skinning matrix of each wing bone in the game's perched pose, in mesh space (bind = spread -> perched = folded), as the game
# composes it (src/birdmodel.js: the idle clip at t = 0 for the wings, the trunk bones at their bind pose). Measured in three.js from
# boneMatrixWorld * boneInverse; Blender's own evaluation of the idle action places the root differently (4 mm), so it is not used.
S_PERCH = {
	'wing_l': Matrix( ( ( - 0.228915, 0.435770, - 0.671472, 0.075984 ), ( 0.379728, - 0.266474, - 0.620812, 0.027424 ),
		( - 0.384332, - 0.482379, - 0.387553, 0.105440 ), ( 0, 0, 0, 1 ) ) ),
	'wing_r': Matrix( ( ( - 0.228915, - 0.435770, 0.671472, - 0.075984 ), ( - 0.379728, - 0.266474, - 0.620812, 0.027424 ),
		( 0.384332, - 0.482379, - 0.387553, 0.105440 ), ( 0, 0, 0, 1 ) ) ),
}


def smooth( e0, e1, x ):
	t = np.clip( ( x - e0 ) / ( e1 - e0 ), 0.0, 1.0 )
	return t * t * ( 3 - 2 * t )


def norm( v ):
	v = np.asarray( v, dtype = np.float64 )
	return v / np.linalg.norm( v )


# ------------------------------------------------------------------------------------------------ the body as a distance field
A_AX = norm( ( 0, - 0.050, 0.048 ) )  # trunk axis, vent -> upper breast
D_AX = norm( ( 0, 0.048, 0.050 ) )  # dorsal, perpendicular to it
X_AX = np.array( ( 1.0, 0, 0 ) )
C_TRUNK = np.array( ( 0, 0.0015, 0.052 ) )
H_C = np.array( ( 0, - 0.0205, 0.0915 ) )  # head centre


def frame( a, b, c ): return np.stack( [ a, b, c ], 1 )  # columns = local axes


R_TRUNK = frame( X_AX, A_AX, D_AX )
_t = math.radians( - 16 )
R_RUMP = frame( X_AX, norm( ( 0, math.cos( _t ), math.sin( _t ) ) ), norm( ( 0, - math.sin( _t ), math.cos( _t ) ) ) )


def sd_ell( P, c, r, R = None ):
	Q = P - np.asarray( c )
	if R is not None: Q = Q @ R
	r = np.asarray( r )
	k0 = np.linalg.norm( Q / r, axis = 1 )
	k1 = np.linalg.norm( Q / ( r * r ), axis = 1 )
	return k0 * ( k0 - 1 ) / np.maximum( k1, 1e-9 )


def smin( a, b, k ):
	h = np.clip( 0.5 + 0.5 * ( b - a ) / k, 0, 1 )
	return b * ( 1 - h ) + a * h - k * h * ( 1 - h )


def body_sdf( P ):
	d = sd_ell( P, C_TRUNK, ( 0.0205, 0.0370, 0.0225 ), R_TRUNK )
	d = smin( d, sd_ell( P, ( 0, - 0.0070, 0.0430 ), ( 0.0185, 0.0195, 0.0190 ) ), 0.007 )  # belly
	d = smin( d, sd_ell( P, ( 0, - 0.0150, 0.0620 ), ( 0.0172, 0.0145, 0.0160 ) ), 0.007 )  # breast
	d = smin( d, sd_ell( P, ( 0, 0.0235, 0.0400 ), ( 0.0105, 0.0135, 0.0080 ), R_RUMP ), 0.006 )  # rump
	d = smin( d, sd_ell( P, ( 0, 0.0185, 0.0300 ), ( 0.0098, 0.0110, 0.0072 ) ), 0.005 )  # vent
	for s in ( 1, - 1 ): d = smin( d, sd_ell( P, ( s * 0.0088, - 0.0015, 0.0300 ), ( 0.0058, 0.0070, 0.0072 ) ), 0.004 )  # thighs
	head = sd_ell( P, H_C, ( 0.0124, 0.0150, 0.0142 ) )
	head = smin( head, sd_ell( P, ( 0, - 0.0296, 0.0898 ), ( 0.0080, 0.0062, 0.0078 ) ), 0.004 )  # face
	for s in ( 1, - 1 ): head = smin( head, sd_ell( P, ( s * 0.0050, - 0.0245, 0.0850 ), ( 0.0068, 0.0088, 0.0066 ) ), 0.004 )  # jowls
	neck = sd_ell( P, ( 0, - 0.0135, 0.0770 ), ( 0.0138, 0.0138, 0.0128 ) )
	d = smin( d, neck, 0.008 )
	return smin( d, head, 0.009 )


def surface_nets( F, origin, h ):
	nx, ny, nz = F.shape
	sums = np.zeros( ( nx - 1, ny - 1, nz - 1, 3 ) )
	cnt = np.zeros( ( nx - 1, ny - 1, nz - 1 ) )
	E = [ ( ( 0, 0, 0 ), ( 1, 0, 0 ) ), ( ( 0, 1, 0 ), ( 1, 1, 0 ) ), ( ( 0, 0, 1 ), ( 1, 0, 1 ) ), ( ( 0, 1, 1 ), ( 1, 1, 1 ) ),
		( ( 0, 0, 0 ), ( 0, 1, 0 ) ), ( ( 1, 0, 0 ), ( 1, 1, 0 ) ), ( ( 0, 0, 1 ), ( 0, 1, 1 ) ), ( ( 1, 0, 1 ), ( 1, 1, 1 ) ),
		( ( 0, 0, 0 ), ( 0, 0, 1 ) ), ( ( 1, 0, 0 ), ( 1, 0, 1 ) ), ( ( 0, 1, 0 ), ( 0, 1, 1 ) ), ( ( 1, 1, 0 ), ( 1, 1, 1 ) ) ]
	sl = lambda o: F[ o[ 0 ]:nx - 1 + o[ 0 ], o[ 1 ]:ny - 1 + o[ 1 ], o[ 2 ]:nz - 1 + o[ 2 ] ]
	for o1, o2 in E:
		f1, f2 = sl( o1 ), sl( o2 )
		m = ( f1 < 0 ) != ( f2 < 0 )
		t = np.where( m, f1 / np.where( m, f1 - f2, 1 ), 0 )
		for a in range( 3 ): sums[ ..., a ] += np.where( m, o1[ a ] + t * ( o2[ a ] - o1[ a ] ), 0 )
		cnt += m
	has = cnt > 0
	idx = - np.ones( has.shape, dtype = np.int64 )
	idx[ has ] = np.arange( has.sum() )
	I, J, K = np.nonzero( has )
	verts = ( np.stack( [ I, J, K ], 1 ) + sums[ has ] / cnt[ has ][ :, None ] ) * h + origin
	quads = []
	# one quad around every grid edge with a sign change, wound so that it faces from inside to outside
	m = ( F[ :-1, 1:-1, 1:-1 ] < 0 ) != ( F[ 1:, 1:-1, 1:-1 ] < 0 )
	i, j, k = np.nonzero( m ); j = j + 1; k = k + 1
	q = np.stack( [ idx[ i, j - 1, k - 1 ], idx[ i, j, k - 1 ], idx[ i, j, k ], idx[ i, j - 1, k ] ], 1 )
	fl = ~( F[ i, j, k ] < 0 ); q[ fl ] = q[ fl ][ :, ::-1 ]; quads.append( q )
	m = ( F[ 1:-1, :-1, 1:-1 ] < 0 ) != ( F[ 1:-1, 1:, 1:-1 ] < 0 )
	i, j, k = np.nonzero( m ); i = i + 1; k = k + 1
	q = np.stack( [ idx[ i - 1, j, k - 1 ], idx[ i - 1, j, k ], idx[ i, j, k ], idx[ i, j, k - 1 ] ], 1 )
	fl = ~( F[ i, j, k ] < 0 ); q[ fl ] = q[ fl ][ :, ::-1 ]; quads.append( q )
	m = ( F[ 1:-1, 1:-1, :-1 ] < 0 ) != ( F[ 1:-1, 1:-1, 1: ] < 0 )
	i, j, k = np.nonzero( m ); i = i + 1; j = j + 1
	q = np.stack( [ idx[ i - 1, j - 1, k ], idx[ i, j - 1, k ], idx[ i, j, k ], idx[ i - 1, j, k ] ], 1 )
	fl = ~( F[ i, j, k ] < 0 ); q[ fl ] = q[ fl ][ :, ::-1 ]; quads.append( q )
	return verts, np.concatenate( quads )


h = 0.0005
nx = 111
xs = ( np.arange( nx ) - ( nx - 1 ) / 2 ) * h  # symmetric about x = 0
ys = np.arange( - 0.044, 0.044 + h / 2, h )
zs = np.arange( 0.014, 0.112 + h / 2, h )
G = np.stack( np.meshgrid( xs, ys, zs, indexing = 'ij' ), - 1 ).reshape( - 1, 3 )
F = body_sdf( G ).reshape( len( xs ), len( ys ), len( zs ) )
verts, quads = surface_nets( F, np.array( ( xs[ 0 ], ys[ 0 ], zs[ 0 ] ) ), h )
del G, F
bme = bpy.data.meshes.new( 'bodytmp' )
bme.from_pydata( verts.tolist(), [], quads.tolist() )
bob = bpy.data.objects.new( 'bodytmp', bme )
sc.collection.objects.link( bob )
bpy.context.view_layer.objects.active = bob
bob.select_set( True )
m = bob.modifiers.new( 'sm', 'SMOOTH' ); m.factor = 0.5; m.iterations = 2
m = bob.modifiers.new( 'dec', 'DECIMATE' ); m.ratio = 7000 / ( 2 * len( quads ) ); m.use_symmetry = True; m.symmetry_axis = 'X'
for name in ( 'sm', 'dec' ): bpy.ops.object.modifier_apply( modifier = name )
bm = bmesh.new(); bm.from_mesh( bob.data )
bmesh.ops.recalc_face_normals( bm, faces = bm.faces )
bm.to_mesh( bob.data ); bm.free()
for p in bob.data.polygons: p.use_smooth = True
print( 'BODY surface nets', len( verts ), 'verts', len( quads ), 'quads ->', len( bob.data.polygons ), 'faces' )

# unwrap
bpy.ops.object.mode_set( mode = 'EDIT' )
bpy.ops.mesh.select_all( action = 'SELECT' )
bpy.ops.uv.smart_project( angle_limit = math.radians( 60 ), island_margin = 0.006, area_weight = 0.0, scale_to_bounds = False )
bpy.ops.uv.pack_islands( margin = 0.006 )
bpy.ops.object.mode_set( mode = 'OBJECT' )
bme = bob.data
U_MAX = 0.95  # the strip u > 0.955 holds the plain colours of bill, legs and claws
uvl = bme.uv_layers.active.data
for l in uvl: l.uv = ( l.uv[ 0 ] * U_MAX, l.uv[ 1 ] )


# ------------------------------------------------------------------------------------------------ plumage
def srgb( hx ):
	hx = hx.lstrip( '#' )
	return np.array( [ int( hx[ i:i + 2 ], 16 ) / 255 for i in ( 0, 2, 4 ) ] )


rng = np.random.default_rng( 5 )
LAT = rng.random( ( 64, 64, 64 ) )


def vnoise( P, scale ):
	"""smooth value noise in [-1, 1]"""
	Q = P * scale
	i = np.floor( Q ).astype( np.int64 ); f = Q - i
	f = f * f * ( 3 - 2 * f )
	out = 0
	for dx in ( 0, 1 ):
		for dy in ( 0, 1 ):
			for dz in ( 0, 1 ):
				w = ( f[ :, 0 ] if dx else 1 - f[ :, 0 ] ) * ( f[ :, 1 ] if dy else 1 - f[ :, 1 ] ) * ( f[ :, 2 ] if dz else 1 - f[ :, 2 ] )
				out = out + w * LAT[ ( i[ :, 0 ] + dx ) & 63, ( i[ :, 1 ] + dy ) & 63, ( i[ :, 2 ] + dz ) & 63 ]
	return out * 2 - 1


C = { k: srgb( v ) for k, v in dict(
	black = '#1a1d23', white = '#f3f2ea', yellow = '#ecd23a', yellow2 = '#dcc449', olive = '#899a3f', olive2 = '#a6ac45',
	rump = '#66757f', vent = '#ece9da', nape = '#efeccd', bill = '#26282c', leg = '#4c5560', claw = '#2b2c2f' ).items() }


def lerp( a, b, t ): return a * ( 1 - t[ :, None ] ) + b * t[ :, None ]


def plumage( P, N ):
	x, y, z = P[ :, 0 ], P[ :, 1 ], P[ :, 2 ]
	n0 = vnoise( P, 900 ) * 0.6 + vnoise( P, 2300 ) * 0.4
	Q = P - C_TRUNK
	tau = Q @ A_AX  # + towards the breast
	ven = - ( Q @ D_AX )  # + towards the belly
	nd = N @ D_AX
	# base: yellow below, olive mantle above (the folded wing covers the boundary), a greener shoulder, blue-grey rump, white vent
	col = lerp( C[ 'yellow' ], C[ 'yellow2' ], smooth( 0.2, 0.9, np.abs( N[ :, 0 ] ) ) * 0.7 )
	col = lerp( col, C[ 'olive2' ], smooth( 0.05, 0.35, nd + 0.04 * n0 ) )
	col = lerp( col, C[ 'olive' ], smooth( 0.30, 0.60, nd + 0.05 * n0 ) )
	col = lerp( col, C[ 'rump' ], 0.75 * smooth( 0.022, 0.032, y + 0.002 * n0 ) * smooth( 0.0, 0.4, nd ) )
	col = lerp( col, C[ 'vent' ], smooth( 0.006, 0.020, y + 0.002 * n0 ) * smooth( 0.1, 0.5, - nd ) )
	# hood: around the head centre, reaching furthest down the throat (the bib) and down the sides of the neck (the collar)
	Dh = P - H_C
	r = np.linalg.norm( Dh, axis = 1 )
	Uh = Dh / r[ :, None ]
	R = 0.0185 + 0.0028 * Uh[ :, 0 ] ** 2 + 0.0078 * np.clip( Uh @ norm( ( 0, - 0.15, - 0.99 ) ), 0, None ) + 0.0006 * n0
	hood = 1 - smooth( R - 0.0004, R + 0.0004, r )
	# the stripe down the breast and belly to the vent (broad, a male), widest between the legs
	w = np.interp( tau, [ - 0.040, - 0.034, - 0.020, - 0.004, 0.010, 0.040 ], [ 0.0, 0.0048, 0.0066, 0.0050, 0.0046, 0.0060 ] ) + 0.0005 * n0
	stripe = ( 1 - smooth( w - 0.0004, w + 0.0004, np.abs( x ) ) ) * smooth( 0.0, 0.004, ven ) * smooth( 0.05, 0.3, - nd )
	black = np.maximum( hood, stripe )
	col = lerp( col, C[ 'black' ] * ( 1 + 0.25 * smooth( 0.4, 0.9, N[ :, 2 ] )[ :, None ] * np.array( [ 0.6, 0.9, 1.6 ] ) ), black )
	# white cheek: from the gape back under the eye to the ear coverts, widening backwards
	yc = ( y + 0.0305 ) / 0.0215  # 0 at the gape .. 1 at the back end
	top = 0.0921 + 0.0018 * yc
	bot = 0.0888 - 0.0072 * np.sin( np.clip( yc, 0, 1 ) * math.pi * 0.6 )
	inside = smooth( - 0.02, 0.06, yc ) * ( 1 - smooth( 0.90, 1.0, yc + 0.08 * ( ( z - ( top + bot ) / 2 ) / 0.006 ) ** 2 ) )
	inside = inside * smooth( bot - 0.0004, bot + 0.0004, z + 0.0003 * n0 ) * ( 1 - smooth( top - 0.0004, top + 0.0004, z ) )
	cheek = inside * smooth( 0.25, 0.45, np.abs( N[ :, 0 ] ) ) * smooth( 0.004, 0.006, np.abs( x ) )
	col = lerp( col, C[ 'white' ] * ( 0.93 + 0.05 * n0 )[ :, None ], cheek )
	# the pale nape spot
	ns = ( ( y + 0.0065 ) / 0.0035 ) ** 2 + ( ( z - 0.0818 ) / 0.0042 ) ** 2 + ( x / 0.0030 ) ** 2
	col = lerp( col, C[ 'nape' ], ( 1 - smooth( 0.7, 1.0, ns + 0.15 * n0 ) ) * smooth( 0.0, 0.3, N[ :, 1 ] ) )
	# overlapping feathers: rows of small rounded tips along the body's flow
	f = tau / 0.0021 + 0.35 * vnoise( P, 700 )
	g = np.arctan2( x, ven ) * 0.021 / 0.0019 + 0.35 * vnoise( P + 0.37, 700 )
	g = g + 0.5 * ( np.floor( f ) % 2 )
	a, b = f % 1.0, g % 1.0
	tip = smooth( 0.35, 0.95, a ) * ( 1 - ( 2 * b - 1 ) ** 2 ) - 0.5 * smooth( 0.95, 1.0, a )
	head = smooth( 0.0185, 0.0165, r )
	shade = 1 + ( 0.045 * tip - 0.022 ) * ( 1 - head ) + 0.05 * n0 + 0.025 * vnoise( P, 5200 )
	shade = np.where( black > 0.5, 1 + 0.5 * ( shade - 1 ), shade )
	return np.clip( col * shade[ :, None ], 0, 1 )


def raster( obj, W, H ):
	me = obj.data
	me.calc_loop_triangles()
	uv = me.uv_layers.active.data
	pos = np.array( [ v.co for v in me.vertices ] )
	nrm = np.array( [ v.normal for v in me.vertices ] )
	pix, Ps, Ns = [], [], []
	for t in me.loop_triangles:
		T = np.array( [ uv[ l ].uv for l in t.loops ] ) * ( W, H ) - 0.5
		vi = list( t.vertices )
		x0, y0 = np.floor( T.min( 0 ) ).astype( int ) - 1
		x1, y1 = np.ceil( T.max( 0 ) ).astype( int ) + 1
		X, Y = np.meshgrid( np.arange( max( x0, 0 ), min( x1, W - 1 ) + 1 ), np.arange( max( y0, 0 ), min( y1, H - 1 ) + 1 ) )
		X, Y = X.ravel(), Y.ravel()
		( ax, ay ), ( bx, by ), ( cx, cy ) = T
		den = ( by - cy ) * ( ax - cx ) + ( cx - bx ) * ( ay - cy )
		if abs( den ) < 1e-12: continue
		l0 = ( ( by - cy ) * ( X - cx ) + ( cx - bx ) * ( Y - cy ) ) / den
		l1 = ( ( cy - ay ) * ( X - cx ) + ( ax - cx ) * ( Y - cy ) ) / den
		l2 = 1 - l0 - l1
		ok = ( l0 >= - 0.02 ) & ( l1 >= - 0.02 ) & ( l2 >= - 0.02 )
		if not ok.any(): continue
		L = np.clip( np.stack( [ l0[ ok ], l1[ ok ], l2[ ok ] ], 1 ), 0, 1 )
		L /= L.sum( 1, keepdims = True )
		pix.append( np.stack( [ Y[ ok ], X[ ok ] ], 1 ) )
		Ps.append( L @ pos[ vi ] )
		Ns.append( L @ nrm[ vi ] )
	return np.concatenate( pix ), np.concatenate( Ps ), np.concatenate( Ns )


def dilate( img, known, n ):
	H_, W_ = known.shape
	for _ in range( n ):
		pad = np.pad( img, ( ( 1, 1 ), ( 1, 1 ), ( 0, 0 ) ), mode = 'edge' )
		kp = np.pad( known, 1, mode = 'constant' )
		acc = np.zeros_like( img ); cnt = np.zeros( known.shape )
		for dy in ( 0, 1, 2 ):
			for dx in ( 0, 1, 2 ):
				k = kp[ dy:dy + H_, dx:dx + W_ ]
				acc += pad[ dy:dy + H_, dx:dx + W_ ] * k[ ..., None ]; cnt += k
		fill = ( ~known ) & ( cnt > 0 )
		img[ fill ] = acc[ fill ] / cnt[ fill ][ :, None ]
		known = known | fill
	return img


def save_image( name, arr, path, fmt ):
	H_, W_ = arr.shape[ :2 ]
	im = bpy.data.images.new( name, W_, H_, alpha = arr.shape[ 2 ] == 4 )
	if arr.shape[ 2 ] == 3: arr = np.concatenate( [ arr, np.ones( ( H_, W_, 1 ) ) ], 2 )
	im.pixels = arr.astype( np.float32 ).ravel()  # Blender rows run bottom-up, like v: row 0 = v 0
	im.filepath_raw = path
	im.file_format = fmt
	if fmt == 'JPEG':
		sc.render.image_settings.file_format = 'JPEG'
		sc.render.image_settings.quality = 92
		im.save_render( path, scene = sc )
		im.filepath_raw = path
		im.source = 'FILE'
		im.reload()
	else:
		im.save()
	return im


TW = 1024
pix, Ps, Ns = raster( bob, TW, TW )
Ns /= np.linalg.norm( Ns, axis = 1, keepdims = True )
tex = np.zeros( ( TW, TW, 3 ) )
known = np.zeros( ( TW, TW ), dtype = bool )
tex[ pix[ :, 0 ], pix[ :, 1 ] ] = plumage( Ps, Ns )
known[ pix[ :, 0 ], pix[ :, 1 ] ] = True
tex = dilate( tex, known, 10 )
STRIP = { 'bill': 0.17, 'leg': 0.50, 'claw': 0.83 }
u0 = int( 0.955 * TW )
for k, v in STRIP.items():
	tex[ int( ( v - 0.16 ) * TW ):int( ( v + 0.16 ) * TW ), u0:, : ] = C[ k ]
img = save_image( 'bird_body', tex, TEX_BODY, 'JPEG' )
STRIP_UV = { k: ( 0.978, v ) for k, v in STRIP.items() }
print( 'TEXTURE body', len( pix ), 'texels' )

# ------------------------------------------------------------------------------------------------ the mesh under construction
BM = bmesh.new()
uv_layer = BM.loops.layers.uv.new( 'UVMap' )
dvert = BM.verts.layers.deform.verify()
GROUP = { n: i for i, n in enumerate( BONES ) }
MAT = { 'body': 0, 'feather': 1, 'eye': 2 }
FOLD = []  # (bmesh vert, folded bind-space position)


def add_part( verts, faces, mat, bone = None, uvs = None, weights = None, folded = None ):
	vs = [ BM.verts.new( Vector( p ) ) for p in verts ]
	for i, v in enumerate( vs ):
		if weights is not None:
			for k, x in weights[ i ].items(): v[ dvert ][ GROUP[ k ] ] = x
		elif bone: v[ dvert ][ GROUP[ bone ] ] = 1.0
		if folded is not None: FOLD.append( ( v, Vector( folded[ i ] ) ) )
	for fi, f in enumerate( faces ):
		try: face = BM.faces.new( [ vs[ i ] for i in f ] )
		except ValueError: continue
		face.material_index = MAT[ mat ]
		face.smooth = True
		if uvs is not None:
			u = uvs( fi, f ) if callable( uvs ) else uvs[ fi ]
			for li, loop in enumerate( face.loops ): loop[ uv_layer ].uv = u[ li ]
	return vs


# body: weights head / body over the neck, tail on the rump
N0 = np.array( ( 0, - 0.0135, 0.0770 ) )
NH = norm( H_C - N0 )
bpos = np.array( [ v.co for v in bme.vertices ] )
wh = smooth( - 0.0055, 0.0075, ( bpos - N0 ) @ NH )
wt = 0.7 * smooth( 0.026, 0.038, bpos[ :, 1 ] ) * smooth( 0.050, 0.040, bpos[ :, 2 ] )
bw = []
for i in range( len( bpos ) ):
	w = { 'head': float( wh[ i ] ), 'body': float( ( 1 - wh[ i ] ) * ( 1 - wt[ i ] ) ), 'tail': float( ( 1 - wh[ i ] ) * wt[ i ] ) }
	bw.append( { k: x for k, x in w.items() if x > 0.002 } )
bfaces = [ list( p.vertices ) for p in bme.polygons ]
buvs = [ [ tuple( uvl[ li ].uv ) for li in p.loop_indices ] for p in bme.polygons ]
add_part( [ tuple( p ) for p in bpos ], bfaces, 'body', uvs = buvs, weights = bw )
body_bvh = BVHTree.FromPolygons( [ Vector( p ) for p in bpos ], bfaces )
bpy.data.objects.remove( bob )


def surface( origin, direction ):
	hit = body_bvh.ray_cast( Vector( origin ), Vector( direction ).normalized(), 1.0 )
	return hit[ 0 ], hit[ 1 ]


def solid_uv( key ):
	u = STRIP_UV[ key ]
	return lambda fi, f: [ u ] * len( f )


# ------------------------------------------------------------------------------------------------ bill
face_pt, _ = surface( ( 0, - 0.08, 0.0895 ), ( 0, 1, 0 ) )
NB = 16
L_BILL = 0.0064  # the bill tip about 42 mm ahead of the body centre, as the game's head probe expects
stations = [ ( - 0.0024, 0.0033, 0.0031, 0.0 ), ( 0.0, 0.0030, 0.0028, 0.0 ), ( 0.0022, 0.0024, 0.0022, - 0.00005 ),
	( 0.0043, 0.0015, 0.0014, - 0.00018 ), ( 0.0059, 0.0006, 0.00055, - 0.00035 ) ]
bverts = []
for ( d, rx, rz, dz ) in stations:
	for i in range( NB ):
		a = 2 * math.pi * i / NB
		zz = rz * math.sin( a ) * ( 1.0 if math.sin( a ) > 0 else 0.85 )  # the lower mandible a little shallower
		bverts.append( ( rx * math.cos( a ), face_pt.y - d, 0.0893 + dz + zz ) )
bverts.append( ( 0, face_pt.y - L_BILL, 0.0893 - 0.00045 ) )
bfac = []
for k in range( len( stations ) - 1 ):
	for i in range( NB ):
		a, b = k * NB + i, k * NB + ( i + 1 ) % NB
		bfac.append( [ a, a + NB, b + NB, b ] )
last = ( len( stations ) - 1 ) * NB
for i in range( NB ): bfac.append( [ last + i, len( bverts ) - 1, last + ( i + 1 ) % NB ] )
bfac.append( list( range( NB ) ) )
add_part( bverts, bfac, 'body', bone = 'head', uvs = solid_uv( 'bill' ) )

# ------------------------------------------------------------------------------------------------ eyes
for s in ( 1, - 1 ):
	pt, nrm = surface( ( s * 0.06, - 0.0285, 0.0957 ), ( - s, 0, 0 ) )
	c = pt - nrm * 0.0008
	tmp = bmesh.new()
	bmesh.ops.create_uvsphere( tmp, u_segments = 18, v_segments = 12, radius = 0.0023, matrix = Matrix.Translation( c ) )
	add_part( [ v.co.copy() for v in tmp.verts ], [ [ v.index for v in f.verts ] for f in tmp.faces ], 'eye', bone = 'head' )
	tmp.free()


# ------------------------------------------------------------------------------------------------ legs
def tube( pts, radii, bone, key, seg = 8 ):
	verts, faces = [], []
	for i, ( p, r ) in enumerate( zip( pts, radii ) ):
		d = ( pts[ min( i + 1, len( pts ) - 1 ) ] - pts[ max( i - 1, 0 ) ] ).normalized()
		a = Vector( ( 1, 0, 0 ) ) if abs( d.x ) < 0.9 else Vector( ( 0, 1, 0 ) )
		u = d.cross( a ).normalized(); v = d.cross( u ).normalized()
		for k in range( seg ):
			ang = 2 * math.pi * k / seg
			verts.append( p + ( u * math.cos( ang ) + v * math.sin( ang ) ) * r )
	for i in range( len( pts ) - 1 ):
		for k in range( seg ):
			a, b = i * seg + k, i * seg + ( k + 1 ) % seg
			faces.append( [ a, b, b + seg, a + seg ] )
	verts.append( pts[ 0 ] ); verts.append( pts[ - 1 ] )
	c0, c1 = len( verts ) - 2, len( verts ) - 1
	for k in range( seg ):
		faces.append( [ ( k + 1 ) % seg, k, c0 ] )
		faces.append( [ ( len( pts ) - 1 ) * seg + k, ( len( pts ) - 1 ) * seg + ( k + 1 ) % seg, c1 ] )
	return add_part( verts, faces, 'body', bone = bone, uvs = solid_uv( key ) )


for s in ( 1, - 1 ):
	bone = 'leg_l' if s > 0 else 'leg_r'
	x = s * 0.0085
	ankle = Vector( ( x, - 0.0022, 0.0030 ) )
	tube( [ Vector( ( x, 0.0004, 0.0275 ) ), Vector( ( x, - 0.0008, 0.0150 ) ), ankle ], [ 0.00125, 0.00092, 0.00098 ], bone, 'leg' )
	for ang, L in ( ( - 27, 0.0086 ), ( 0, 0.0104 ), ( 27, 0.0084 ), ( 180, 0.0062 ) ):
		a = math.radians( ang )
		d = Vector( ( s * math.sin( a ) if ang != 180 else 0.0, - math.cos( a ), 0 ) ).normalized()
		pts = [ ankle + d * ( L * t ) + Vector( ( 0, 0, - 0.0021 * min( 1.0, t * 2.5 ) + 0.0004 * t * t ) ) for t in ( 0, 0.2, 0.45, 0.75, 1.0 ) ]
		tube( pts, [ 0.00085, 0.00072, 0.00064, 0.00058, 0.00050 ], bone, 'leg', seg = 7 )
		cp = [ pts[ - 1 ], pts[ - 1 ] + d * 0.0012 - Vector( ( 0, 0, 0.0002 ) ), pts[ - 1 ] + d * 0.0021 - Vector( ( 0, 0, 0.0009 ) ) ]
		tube( cp, [ 0.00045, 0.00030, 0.00005 ], bone, 'claw', seg = 6 )

# ------------------------------------------------------------------------------------------------ feather atlas
AW = AH = 512
COLS = [ 'primary', 'secondary', 'tertial', 'tail', 'tailOuter', 'under', 'upper', 'alula' ]
rnd = random.Random( 11 )


def feather_tile( kind ):
	h, w = AH // 2, AW // 8
	t = ( ( np.arange( h ) + 0.5 ) / h )[ :, None ] * np.ones( ( 1, w ) )  # along: 0 base .. 1 tip
	u = ( ( np.arange( w ) + 0.5 ) / w - 0.5 )[ None, : ] * np.ones( ( h, 1 ) )  # across: outer vane < 0 < inner vane
	asym = dict( primary = 0.50, secondary = 0.72, tertial = 0.95, tail = 0.78, tailOuter = 0.70, under = 1.0, upper = 1.0, alula = 0.6 )[ kind ]
	rnd_tip = dict( under = 0.55, upper = 0.55 ).get( kind, 0.22 )
	hw = 0.5 * ( 0.42 + 0.58 * smooth( 0.0, 0.22, t ) )
	tipz = np.clip( ( t - ( 1 - rnd_tip ) ) / rnd_tip, 0, 1 )
	hw = hw * np.sqrt( np.clip( 1 - tipz ** 2, 0, 1 ) )
	lim = np.where( u < 0, hw * asym, hw )
	rel = np.abs( u ) / np.maximum( lim, 1e-4 )
	base, edge, inner = dict(
		primary = ( '#24282e', '#8f9ca8', '#1d2026' ), secondary = ( '#282e36', '#475b6e', '#22262c' ),
		tertial = ( '#23272d', '#cfd3c3', '#2a2e33' ), tail = ( '#2a3139', '#4a5b6a', '#22272e' ),
		tailOuter = ( '#2b333c', '#f4f3ec', '#262d35' ), under = ( '#f1efe6', '#ffffff', '#ebe8de' ),
		upper = ( '#5f7181', '#71848f', '#55656f' ), alula = ( '#23272d', '#8ea2b2', '#1e2127' ) )[ kind ]
	cb, ce, ci = srgb( base ), srgb( edge ), srgb( inner )
	outer = u < 0
	if kind == 'tertial': e = ( smooth( 0.80, 0.94, rel ) * np.where( outer, 1.0, 0.5 ) + smooth( 0.92, 0.98, t ) ) * 0.8
	elif kind == 'tailOuter': e = np.where( outer, smooth( 0.05, 0.25, rel ), smooth( 0.72, 0.9, t ) * smooth( 0.3, 0.6, rel ) )
	elif kind in ( 'under', 'upper' ): e = smooth( 0.75, 1.0, rel ) * 0.5
	elif kind == 'primary': e = np.where( outer, smooth( 0.84, 0.97, rel ), 0 ) * ( 1 - smooth( 0.75, 0.95, t ) ) + smooth( 0.94, 0.99, t ) * 0.25
	else: e = np.where( outer, smooth( 0.25, 0.55, rel ), smooth( 0.9, 1.0, rel ) * 0.3 ) + smooth( 0.93, 0.99, t ) * 0.35
	e = np.clip( e, 0, 1 )[ ..., None ]
	c = np.where( outer[ ..., None ], cb, cb * 0.6 + ci * 0.4 ) * ( 1 - e ) + ce * e
	barb = 1 + 0.06 * np.sin( ( t * 52 + np.abs( u ) * 34 ) * 2 * np.pi ) + 0.03 * np.sin( ( t * 140 - np.abs( u ) * 80 ) * 2 * np.pi )
	c = c * ( 0.88 + 0.12 * rel )[ ..., None ] * barb[ ..., None ]
	rach = np.clip( 1 - np.abs( u ) / 0.018, 0, 1 ) * ( t < 0.96 )
	c = c * ( 1 - 0.5 * rach[ ..., None ] ) + 0.5 * rach[ ..., None ] * srgb( '#8d8f8c' )
	a = np.clip( ( lim - np.abs( u ) ) * w * 0.9 + 0.5, 0, 1 )
	if kind in ( 'primary', 'secondary', 'tail', 'tailOuter' ):
		for _ in range( 3 ):  # a few splits in the vanes
			ty, sd = 0.3 + rnd.random() * 0.55, rnd.choice( [ - 1, 1 ] )
			split = ( np.abs( t - ty - rel * 0.06 ) < 0.005 ) & ( np.sign( u ) == sd ) & ( rel > 0.55 )
			a = np.where( split, 0, a )
	return np.concatenate( [ np.clip( c, 0, 1 ), a[ ..., None ] ], 2 )


def coverts_tile():
	h, w = AH // 2, AW // 2
	v = ( ( np.arange( h ) + 0.5 ) / h )[ :, None ] * np.ones( ( 1, w ) )  # chord: 0 leading edge .. 1 trailing edge
	u = ( ( np.arange( w ) + 0.5 ) / w )[ None, : ] * np.ones( ( h, 1 ) )  # span: 0 shoulder .. 1 end of the hand
	blue, dark, white, green = srgb( '#5e7288' ), srgb( '#262b32' ), srgb( '#f3f2ec' ), srgb( '#6f7f5a' )
	c = np.zeros( ( h, w, 3 ) ) + blue
	lead = smooth( 0.25, 0.0, v ) * smooth( 0.3, 0.0, u )
	c = c * ( 1 - 0.35 * lead )[ ..., None ] + green * 0.35 * lead[ ..., None ]
	shade = np.zeros( ( h, w ) )
	for ( v0, v1, nf, ph ) in ( ( 0.0, 0.30, 18, 0.0 ), ( 0.26, 0.55, 12, 0.35 ), ( 0.50, 0.92, 8, 0.6 ) ):
		cell = ( u * nf + ph ) % 1.0
		rr = np.hypot( ( cell - 0.5 ) * 1.7, ( np.clip( v, v0, v1 ) - v1 ) / ( v1 - v0 ) * 1.3 )
		band = ( v >= v0 ) & ( v <= v1 )
		shade = np.where( band, np.maximum( shade, np.clip( 1 - rr, 0, 1 ) ), shade )
	c = c * ( 0.88 + 0.16 * shade )[ ..., None ]
	tipline = 0.78 + 0.05 * np.abs( np.sin( u * 8 * np.pi ) )
	bar = smooth( tipline, tipline + 0.05, v ) * smooth( 0.80, 0.72, u )
	c = c * ( 1 - bar[ ..., None ] ) + white * bar[ ..., None ]
	hand = smooth( 0.74, 0.80, u )
	c = c * ( 1 - 0.75 * hand[ ..., None ] ) + dark * 0.75 * hand[ ..., None ]
	scal = 0.95 + 0.045 * np.cos( ( u * 8 + 0.5 ) * 2 * np.pi ) * ( u < 0.78 ) + 0.03 * np.cos( u * 11 * 2 * np.pi ) * ( u >= 0.78 )
	a = np.clip( ( scal - v ) * h * 0.6 + 0.5, 0, 1 )
	c = np.clip( c * ( 1 + 0.05 * np.sin( u * 173 + v * 97 ) * np.sin( v * 211 ) )[ ..., None ], 0, 1 )
	return np.concatenate( [ c, a[ ..., None ] ], 2 )


atlas = np.zeros( ( AH, AW, 4 ) )
for i, k in enumerate( COLS ): atlas[ :AH // 2, i * ( AW // 8 ):( i + 1 ) * ( AW // 8 ) ] = feather_tile( k )
atlas[ AH // 2:, :AW // 2 ] = coverts_tile()
atlas[ ..., :3 ] = dilate( atlas[ ..., :3 ].copy(), atlas[ ..., 3 ] > 0.02, 8 )
fimg = save_image( 'bird_feathers', atlas, TEX_FEATHER, 'PNG' )


def tile_uv( kind, a, b ):
	if kind == 'coverts': return ( a * 0.5, 0.5 + b * 0.5 )
	i = COLS.index( kind )
	return ( ( i + a ) / 8, b * 0.5 )


# ------------------------------------------------------------------------------------------------ feather cards
def card_geom( root, along, side, up, length, width, width_root, droop, segs, lift = 0.0 ):
	"""2 (segs + 1) points: pairs (outer vane edge, inner vane edge) from the root to the tip"""
	root, along, side, up = Vector( root ), Vector( along ).normalized(), Vector( side ).normalized(), Vector( up ).normalized()
	pts = []
	for k in range( segs + 1 ):
		t = k / segs
		c = root + along * ( length * t ) - up * ( droop * t * t ) + up * ( lift * math.sin( math.pi * t ) )
		wd = width_root + ( width - width_root ) * min( 1.0, t / 0.25 )
		pts += [ c - side * ( wd / 2 ), c + side * ( wd / 2 ) ]
	return pts


def card_faces( segs ):
	return [ [ 2 * k, 2 * k + 1, 2 * k + 3, 2 * k + 2 ] for k in range( segs ) ]


def card_uvs( kind, segs ):
	out = []
	for k in range( segs ):
		t0, t1 = k / segs, ( k + 1 ) / segs
		out.append( [ tile_uv( kind, 0, t0 ), tile_uv( kind, 1, t0 ), tile_uv( kind, 1, t1 ), tile_uv( kind, 0, t1 ) ] )
	return out


def face_normal( pts, f ):
	a, b, c = Vector( pts[ f[ 0 ] ] ), Vector( pts[ f[ 1 ] ] ), Vector( pts[ f[ 2 ] ] )
	return ( b - a ).cross( c - a )


def wing_cards():
	"""the left wing, spread (bind space): primaries P1 (inner) .. P9, secondaries S1 (at the wrist) .. S6, tertials, alula"""
	Z = 0.0705
	cards = []
	for k in range( 9 ):
		root = ( 0.0580 + 0.0021 * k, - 0.0045 - 0.0005 * k, Z + 0.00010 * k )
		L = [ 0.044, 0.046, 0.048, 0.050, 0.052, 0.054, 0.0545, 0.0535, 0.046 ][ k ]
		cards.append( dict( kind = 'primary', name = 'P%d' % ( k + 1 ), i = k + 1, root = root, ang = math.radians( 74 - 7.6 * k ), L = L, W = 0.0118, Wr = 0.0040, droop = 0.0018, layer = 9 - k ) )
	for k in range( 6 ):
		root = ( 0.0560 - 0.0044 * k, - 0.0040, Z - 0.0004 + 0.00012 * k )
		cards.append( dict( kind = 'secondary', name = 'S%d' % ( k + 1 ), i = k + 1, root = root, ang = math.radians( 80 + 2.4 * k ), L = 0.0395 - 0.0004 * k, W = 0.0092, Wr = 0.0050, droop = 0.0010, layer = 10 + k ) )
	for k in range( 3 ):
		root = ( 0.0300 - 0.0038 * k, - 0.0025, Z + 0.0003 + 0.00015 * k )
		cards.append( dict( kind = 'tertial', name = 'T%d' % ( k + 1 ), i = k + 1, root = root, ang = math.radians( 95 + 4 * k ), L = 0.0340 - 0.0012 * k, W = 0.0100, Wr = 0.0055, droop = 0.0008, layer = 16 + k ) )
	cards.append( dict( kind = 'alula', name = 'A', i = 1, root = ( 0.058, - 0.0098, Z + 0.0012 ), ang = math.radians( 18 ), L = 0.0120, W = 0.0040, Wr = 0.0022, droop = 0.0, layer = 0 ) )
	return cards


def folded_layout( c ):
	"""the folded wing in (s, t): s along the wing from the shoulder, t across it (+ towards the back). (root s, root t, angle towards
	+t, length, width). Top to bottom: tertials, secondaries, primaries (reaching the tip); the coverts lie over all their bases."""
	k, i = c[ 'kind' ], c[ 'i' ]
	if k == 'tertial': return ( 0.0105 - 0.0010 * i, 0.0098 - 0.0024 * i, math.radians( - 4.0 - 1.0 * i ), 0.0335 - 0.0020 * i, 0.0085 )
	if k == 'secondary': return ( 0.0150 - 0.0004 * i, 0.0055 - 0.0016 * i, math.radians( - 1.0 + 0.3 * i ), 0.0365 + 0.0003 * i, 0.0078 )
	if k == 'primary': return ( 0.0190 + 0.0010 * i, - 0.0040 - 0.0006 * i, math.radians( 1.5 + 0.7 * i ), [ 0.040, 0.042, 0.044, 0.046, 0.048, 0.050, 0.051, 0.050, 0.045 ][ i - 1 ], 0.0090 )
	return ( 0.0030, - 0.0105, math.radians( 6 ), 0.0110, 0.0036 )  # alula, under the coverts at the bend of the wing


# the folded frame in perched space (left wing): from the shoulder back along the flank towards the base of the tail
SH = Vector( ( 0.0179, - 0.0094, 0.0742 ) )  # the wing bone's head
TIP = Vector( ( 0.0118, 0.0440, 0.0330 ) )
E1 = ( TIP - SH ).normalized()
MID = np.array( SH.lerp( TIP, 0.4 ) )
g = np.zeros( 3 )
for a in range( 3 ):
	dp = np.zeros( 3 ); dp[ a ] = 1e-5
	g[ a ] = ( body_sdf( np.array( [ MID + dp ] ) )[ 0 ] - body_sdf( np.array( [ MID - dp ] ) )[ 0 ] ) / 2e-5
E3 = Vector( g ).normalized()
E3 = ( E3 - E1 * E3.dot( E1 ) ).normalized()  # outward
E2 = E3.cross( E1 ).normalized()  # across the wing, towards the back
if E2.z < 0: E2 = - E2
assert E1.cross( E2 ).dot( E3 ) > 0
print( 'FOLD frame E1', tuple( round( x, 3 ) for x in E1 ), 'E2', tuple( round( x, 3 ) for x in E2 ), 'E3', tuple( round( x, 3 ) for x in E3 ) )

# the drape field: the offset along E3 that lays the plane (s, t) onto the flank, solved on a 1 mm grid, carried on unchanged past
# the end of the body (the wing tips continue over the tail), and smoothed so that all feather layers share one calm surface
FS = np.arange( - 0.010, 0.090, 0.001 )
FT = np.arange( - 0.024, 0.022, 0.001 )
SS, TT = np.meshgrid( FS, FT, indexing = 'ij' )
Pg = ( np.array( SH )[ None, None, : ] + SS[ ..., None ] * np.array( E1 ) + TT[ ..., None ] * np.array( E2 ) ).reshape( - 1, 3 )
e3 = np.array( E3 )
lo = np.full( len( Pg ), - 0.016 ); hi = np.full( len( Pg ), 0.016 )
valid = body_sdf( Pg + e3 * lo[ :, None ] ) < 0
for _ in range( 26 ):
	mid = ( lo + hi ) / 2
	ins = body_sdf( Pg + e3 * mid[ :, None ] ) < 0
	lo = np.where( ins, mid, lo ); hi = np.where( ins, hi, mid )
LAM = hi.reshape( SS.shape ); valid = valid.reshape( SS.shape )
cols = []
for j in range( LAM.shape[ 1 ] ):
	v = np.nonzero( valid[ :, j ] )[ 0 ]
	if len( v ): LAM[ :, j ] = np.interp( np.arange( len( FS ) ), v, LAM[ v, j ] ); cols.append( j )
for i in range( LAM.shape[ 0 ] ): LAM[ i, : ] = np.interp( np.arange( len( FT ) ), cols, LAM[ i, cols ] )
ker = np.exp( - 0.5 * ( np.arange( - 6, 7 ) / 2.5 ) ** 2 ); ker /= ker.sum()
for ax in ( 0, 1 ):
	pad = np.pad( LAM, [ ( 6, 6 ) if a == ax else ( 0, 0 ) for a in ( 0, 1 ) ], mode = 'edge' )
	LAM = np.apply_along_axis( lambda r: np.convolve( r, ker, mode = 'valid' ), ax, pad )


def lam_at( s_, t_ ):
	fi = np.clip( ( s_ - FS[ 0 ] ) / 0.001, 0, len( FS ) - 1.001 ); fj = np.clip( ( t_ - FT[ 0 ] ) / 0.001, 0, len( FT ) - 1.001 )
	i0, j0 = int( fi ), int( fj ); a, b = fi - i0, fj - j0
	return ( LAM[ i0, j0 ] * ( 1 - a ) * ( 1 - b ) + LAM[ i0 + 1, j0 ] * a * ( 1 - b ) + LAM[ i0, j0 + 1 ] * ( 1 - a ) * b + LAM[ i0 + 1, j0 + 1 ] * a * b )


def fold_xyz( s_, t_, gap ):
	p = SH + E1 * s_ + E2 * t_ + E3 * ( lam_at( s_, t_ ) + gap )
	if body_sdf( np.array( [ p ] ) )[ 0 ] < gap:  # where the smoothing pulled the surface into the body: out again
		lo_, hi_ = 0.0, 0.01
		for _ in range( 20 ):
			m_ = ( lo_ + hi_ ) / 2
			if body_sdf( np.array( [ p + E3 * m_ ] ) )[ 0 ] < gap: lo_ = m_
			else: hi_ = m_
		p = p + E3 * hi_
	return p


def folded_card( s0, t0, ang, L, W, Wr, segs, gap ):
	"""the same point order as card_geom: (outer vane edge, inner vane edge) pairs; the outer vane towards -t (downwards)"""
	al = ( math.cos( ang ), math.sin( ang ) ); pe = ( - math.sin( ang ), math.cos( ang ) )
	pts = []
	for k in range( segs + 1 ):
		t = k / segs
		cs, ct = s0 + al[ 0 ] * L * t, t0 + al[ 1 ] * L * t
		wd = Wr + ( W - Wr ) * min( 1.0, t / 0.25 )
		pts += [ fold_xyz( cs - pe[ 0 ] * wd / 2, ct - pe[ 1 ] * wd / 2, gap ), fold_xyz( cs + pe[ 0 ] * wd / 2, ct + pe[ 1 ] * wd / 2, gap ) ]
	return pts


# the spread wing is drawn level for flight: the game pitches the trunk (and the wings with it) 45 degrees forward in flight, so in
# the bind pose the wing plane is tilted back by that much about the shoulder line
TILT = math.radians( - 45 )
Y0, Z0 = - 0.0060, 0.0705


def tilt( p ):
	y, z = p[ 1 ] - Y0, p[ 2 ] - Z0
	return Vector( ( p[ 0 ], Y0 + y * math.cos( TILT ) - z * math.sin( TILT ), Z0 + y * math.sin( TILT ) + z * math.cos( TILT ) ) )


def build_wing( s ):
	bone = 'wing_l' if s > 0 else 'wing_r'
	Sinv = S_PERCH[ bone ].inverted()
	mir = lambda p: Vector( ( s * p[ 0 ], p[ 1 ], p[ 2 ] ) )
	parts = []
	for c in wing_cards():
		segs = 5 if c[ 'kind' ] in ( 'primary', 'secondary', 'tertial' ) else 3
		along = ( math.cos( c[ 'ang' ] ), math.sin( c[ 'ang' ] ), 0 )
		side = ( - along[ 1 ], along[ 0 ], 0 )  # the outer vane (u = 0) at root - side: distal / towards the leading edge
		sp = card_geom( c[ 'root' ], along, side, ( 0, 0, 1 ), c[ 'L' ], c[ 'W' ], c[ 'Wr' ], c[ 'droop' ], segs )
		faces = card_faces( segs )
		uvs = card_uvs( c[ 'kind' ], segs )
		if face_normal( sp, faces[ 0 ] ).z < 0: faces = [ f[ ::-1 ] for f in faces ]; uvs = [ u[ ::-1 ] for u in uvs ]
		fs, ft, fa, fl, fw = folded_layout( c )
		fp = folded_card( fs, ft, fa, fl, fw, c[ 'Wr' ] * 0.9, segs, 0.0004 + 0.00011 * c[ 'layer' ] )
		if face_normal( fp, faces[ 0 ] ).dot( E3 ) < 0: print( 'WARN folded card faces inwards', c[ 'name' ] )
		parts.append( ( [ tilt( p ) for p in sp ], fp, faces, uvs ) )
	# coverts: one cambered plate over the arm and the hand (u span, v chord); folded: a rounded shield over the bases of the
	# flight feathers, the rows across the wing, the white bar slanting down and back, the dark primary coverts at the bend
	Z = 0.0705
	NU, NV = 11, 5
	sp, fp, uvp = [], [], []
	for i in range( NU ):
		u = i / ( NU - 1 )
		x = 0.016 + 0.066 * u
		le = - 0.0085 - 0.0022 * math.sin( math.pi * min( 1.0, u / 0.65 ) * 0.5 ) + 0.004 * max( 0.0, u - 0.65 ) / 0.35
		te = 0.0135 - 0.0105 * float( smooth( 0.62, 0.80, u ) ) - 0.003 * max( 0.0, u - 0.8 ) / 0.2
		s_front = - 0.0010 + 0.0060 * ( 2 * u - 1 ) ** 2
		s_back = 0.0205 + 0.0075 * u
		for j in range( NV ):
			v = j / ( NV - 1 )
			sp.append( tilt( Vector( ( x, le + ( te - le ) * v, Z + 0.0013 + 0.0016 * math.sin( math.pi * ( 0.25 + 0.75 * v ) ) * ( 1 - 0.5 * u ) ) ) ) )
			fp.append( fold_xyz( s_front + ( s_back - s_front ) * v, 0.0088 - 0.0200 * u, 0.0004 + 0.00011 * 22 ) )
			uvp.append( tile_uv( 'coverts', u, v ) )
	faces = [ [ i * NV + j, ( i + 1 ) * NV + j, ( i + 1 ) * NV + j + 1, i * NV + j + 1 ] for i in range( NU - 1 ) for j in range( NV - 1 ) ]
	if face_normal( sp, faces[ 0 ] ).dot( Vector( ( 0, - math.sin( TILT ), math.cos( TILT ) ) ) ) < 0: faces = [ f[ ::-1 ] for f in faces ]
	if face_normal( fp, faces[ 0 ] ).dot( E3 ) < 0: print( 'WARN folded coverts face inwards' )
	parts.append( ( sp, fp, faces, [ [ uvp[ k ] for k in f ] for f in faces ] ) )
	# into the mesh: mirrored for the right wing (and the winding with it); folded positions to bind space
	for ( sp, fp, faces, uvs ) in parts:
		spm = [ mir( p ) for p in sp ]
		fpm = [ Sinv @ mir( p ) for p in fp ]
		fc = faces if s > 0 else [ f[ ::-1 ] for f in faces ]
		uv = uvs if s > 0 else [ u[ ::-1 ] for u in uvs ]
		add_part( spm, fc, 'feather', bone = bone, uvs = uv, folded = fpm )


build_wing( 1 )
build_wing( - 1 )

# ------------------------------------------------------------------------------------------------ tail
TB = Vector( ( 0, 0.0255, 0.0350 ) )
for k in range( 12 ):
	f = ( k - 5.5 ) / 5.5  # -1 .. 1
	root = TB + Vector( ( 0.0046 * f, 0.0004 * abs( f ), - 0.0008 * abs( f ) ) )
	L = 0.0625 - 0.0022 * abs( f ) ** 2
	tipx = 0.0098 * f
	along = Vector( ( ( tipx - root.x ) / L, 1.0, - 0.20 ) ).normalized()
	side = Vector( ( along.y, - along.x, 0 ) ).normalized() * ( - 1 if f > 0 else 1 )  # the outer vane (root - side) away from the centre
	kind = 'tailOuter' if abs( f ) > 0.95 else 'tail'
	up = Vector( ( 0, 0.2, 1 ) ).normalized()
	z_on_top = 0.00022 * ( 5.5 - abs( k - 5.5 ) )  # the central pair on top
	pts = card_geom( root + up * z_on_top, along, side, up, L, 0.0086, 0.0040, 0.0012, 5, lift = 0.0008 )
	faces = card_faces( 5 )
	uvs = card_uvs( kind, 5 )
	if face_normal( pts, faces[ 0 ] ).z < 0: faces = [ q[ ::-1 ] for q in faces ]; uvs = [ u[ ::-1 ] for u in uvs ]
	add_part( pts, faces, 'feather', bone = 'tail', uvs = uvs )
for ( kind, root, L, W, lift ) in ( ( 'under', ( 0, 0.0170, 0.0285 ), 0.0300, 0.0150, - 0.0009 ), ( 'upper', ( 0, 0.0195, 0.0405 ), 0.0260, 0.0145, 0.0012 ) ):
	along = Vector( ( 0, 1, - 0.28 if kind == 'under' else - 0.30 ) ).normalized()
	pts = card_geom( Vector( root ), along, ( 1, 0, 0 ), ( 0, 0, 1 ), L, W, W * 0.8, 0.0018 if kind == 'under' else 0.0008, 4, lift = lift )
	faces = card_faces( 4 ); uvs = card_uvs( kind, 4 )
	if face_normal( pts, faces[ 0 ] ).z < 0: faces = [ q[ ::-1 ] for q in faces ]; uvs = [ u[ ::-1 ] for u in uvs ]
	add_part( pts, faces, 'feather', bone = 'tail', uvs = uvs )

# ------------------------------------------------------------------------------------------------ object, shape key, materials, skin
me = bpy.data.meshes.new( 'great_tit' )
BM.verts.index_update()
fold_index = [ ( v.index, p ) for v, p in FOLD ]
BM.to_mesh( me )
BM.free()
ob = bpy.data.objects.new( 'great_tit_new', me )
sc.collection.objects.link( ob )
for n in BONES: ob.vertex_groups.new( name = n )
ob.shape_key_add( name = 'Basis', from_mix = False )
kf = ob.shape_key_add( name = 'folded', from_mix = False )
for i, p in fold_index: kf.data[ i ].co = p
me.shape_keys.use_relative = True


def material( name, setup ):
	mat = bpy.data.materials.new( name )
	mat.use_nodes = True
	nt = mat.node_tree
	setup( mat, nt, nt.nodes[ 'Principled BSDF' ] )
	me.materials.append( mat )


def m_body( mat, nt, bsdf ):
	tx = nt.nodes.new( 'ShaderNodeTexImage' ); tx.image = img
	nt.links.new( tx.outputs[ 'Color' ], bsdf.inputs[ 'Base Color' ] )
	bsdf.inputs[ 'Roughness' ].default_value = 0.85


def m_feather( mat, nt, bsdf ):
	tx = nt.nodes.new( 'ShaderNodeTexImage' ); tx.image = fimg
	nt.links.new( tx.outputs[ 'Color' ], bsdf.inputs[ 'Base Color' ] )
	nt.links.new( tx.outputs[ 'Alpha' ], bsdf.inputs[ 'Alpha' ] )
	bsdf.inputs[ 'Roughness' ].default_value = 0.72
	mat.use_backface_culling = False
	mat.blend_method = 'CLIP'


def m_eye( mat, nt, bsdf ):
	bsdf.inputs[ 'Base Color' ].default_value = ( 0.004, 0.003, 0.003, 1 )
	bsdf.inputs[ 'Roughness' ].default_value = 0.1


material( 'bird_body', m_body )
material( 'bird_feathers', m_feather )
material( 'bird_eye', m_eye )
ob.parent = rig
am = ob.modifiers.new( 'Armature', 'ARMATURE' ); am.object = rig

P = [ v.co for v in me.vertices ]
print( 'NEWBIRD verts', len( me.vertices ), 'tris', sum( len( p.vertices ) - 2 for p in me.polygons ), 'folded verts', len( fold_index ) )
print( 'NEWBIRD bbox', [ round( min( p[ i ] for p in P ), 4 ) for i in range( 3 ) ], [ round( max( p[ i ] for p in P ), 4 ) for i in range( 3 ) ] )
print( 'NEWBIRD bill tip y', round( face_pt.y - L_BILL, 4 ) )

for o in bpy.data.objects: o.select_set( False )
ob.select_set( True ); rig.select_set( True )
bpy.context.view_layer.objects.active = rig
bpy.ops.export_scene.gltf( filepath = OUT, export_format = 'GLB', use_selection = True, export_skins = True, export_animations = False,
	export_morph = True, export_morph_normal = True, export_vertex_color = 'NONE', export_yup = True, export_texcoords = True,
	export_normals = True, export_materials = 'EXPORT', export_image_format = 'WEBP', export_image_quality = 90, export_apply = False )
bpy.ops.wm.save_as_mainfile( filepath = OUT.replace( '.glb', '.blend' ) )
