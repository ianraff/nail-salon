"""
Builds a smooth 3D hand and renders it with Blender (Cycles) for each skin tone.

    python render_hand.py [--preview] [--only N]

Run with a Python that has `bpy`, `numpy` and `scikit-image` installed
(pip install bpy scikit-image). Writes:
    ../img/hand-<n>.webp    whole hand, seen from above (transparent background)
    ../img/finger-<n>.webp  close-up of one fingertip for the painting screen

The hand layout (finger bases, angles, lengths, widths) is the FINGERS table in
app.js, so painted nails land exactly on the rendered fingertips.
"""
import math
import os
import sys

import bpy
import numpy as np
from PIL import Image
from skimage import measure

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'img')
PREVIEW = '--preview' in sys.argv
ONLY = int(sys.argv[sys.argv.index('--only') + 1]) if '--only' in sys.argv else None

# keep in sync with app.js
SKINS = ['#FFE3D0', '#F6CBA8', '#E2AE85', '#C68B5F', '#9C6441', '#6B4429']
FINGERS = [  # x, y, lean (deg), len, width at base, width at tip — thumb, index, middle, ring, pinky
    (585, 585, 50, 245, 132, 100),
    (425, 445, 7, 405, 108, 84),
    (322, 442, -6, 425, 108, 86),
    (232, 458, -18, 362, 102, 82),
    (178, 500, -42, 255, 96, 74),
]
HB = dict(x=-160, y=-40, w=1100, h=960)    # area of design space covered by hand-<n>.webp
CLOSE = dict(finger=2, half_w=130, above=24, below=300)  # close-up crop, in the finger's own frame
SCALE = 0.01                                 # design units -> metres

# ------------------------------------------------------------------ signed distance field
def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0.0, 1.0)
    return b * (1 - h) + a * h - k * h * (1 - h)


def round_cone(P, a, b, r1, r2):
    """Distance to a capsule that tapers from radius r1 at a to r2 at b (Inigo Quilez)."""
    a = np.asarray(a, np.float32); b = np.asarray(b, np.float32)
    ba = b - a
    l2 = float(ba @ ba)
    rr = r1 - r2
    a2 = l2 - rr * rr
    il2 = 1.0 / l2
    pa = P - a
    y = pa @ ba
    z = y - l2
    x2v = pa * l2 - y[..., None] * ba
    x2 = np.einsum('...i,...i->...', x2v, x2v)
    y2 = y * y * l2
    z2 = z * z * l2
    k = math.copysign(1, rr) * rr * rr * x2
    d_mid = (np.sqrt(np.maximum(x2 * a2 * il2, 0)) + y * rr) * il2 - r1
    d_top = np.sqrt(x2 + z2) * il2 - r2
    d_bot = np.sqrt(x2 + y2) * il2 - r1
    return np.where(np.sign(z) * a2 * z2 > k, d_top, np.where(np.sign(y) * a2 * y2 < k, d_bot, d_mid))


def fpt(f, lx, ly, z=0.0):
    """Point in a finger's frame (origin at its base, -y toward the tip) -> design space."""
    x, y, a = f[0], f[1], math.radians(f[2])
    c, s = math.cos(a), math.sin(a)
    return (x + lx * c - ly * s, y + lx * s + ly * c, z)


def hand_sdf(P):
    # Fingers rest on the table; z is height. Palm is a flattened slab.
    d_fingers = None
    for i, f in enumerate(FINGERS):
        _, _, _, ln, wb, wt = f
        rb, rt = wb * 0.47, wt / 2
        rm = (rb + rt) / 2 * 1.03
        zb, zt = rb * 0.75, rt * 0.8
        base = fpt(f, 0, wb * 0.35, zb * 0.95)
        mid = fpt(f, 0, -ln * 0.5, (zb + zt) / 2)
        tip = fpt(f, 0, -ln + rt, zt)
        d = smin(round_cone(P, base, mid, rb, rm), round_cone(P, mid, tip, rm, rt), 8)
        d_fingers = d if d_fingers is None else np.minimum(d_fingers, d)

    # palm: flattened in z, built from rounded bars under each finger, fused together
    Q = P.copy()
    Q[..., 2] = (Q[..., 2] - 38) * 1.3
    d_palm = None
    bars = []
    for f in FINGERS[1:]:
        top = fpt(f, 0, f[4] * 0.2)
        bars.append((top, (top[0] + (400 - top[0]) * 0.3, 1050), f[4] / 2 + 6, 50))
    t = FINGERS[0]
    bars.append((fpt(t, 0, t[4] * 0.2), (500, 1000), 72, 110))   # thumb mound
    for top, bot, r, kk in bars:
        d = round_cone(Q, (top[0], top[1], 0), (bot[0], bot[1], 0), r, r) / 1.15
        d_palm = d if d_palm is None else smin(d_palm, d, kk)

    # knuckle bumps on the back of the hand
    for f in FINGERS[1:]:
        kx, ky, _ = fpt(f, 0, f[4] * 0.15)
        d = np.sqrt((P[..., 0] - kx) ** 2 + (P[..., 1] - ky) ** 2 + ((P[..., 2] - 52) * 1.5) ** 2) / 1.5 - f[4] * 0.3
        d_palm = smin(d_palm, d, 20)
    return smin(d_palm, d_fingers, 22)


def build_mesh(step):
    x0, x1 = HB['x'] - 40, HB['x'] + HB['w'] + 40
    y0, y1 = HB['y'] - 40, 1080
    z0, z1 = -10, 150
    xs = np.arange(x0, x1, step, dtype=np.float32)
    ys = np.arange(y0, y1, step, dtype=np.float32)
    zs = np.arange(z0, z1, step, dtype=np.float32)
    vol = np.empty((len(xs), len(ys), len(zs)), np.float32)
    # evaluate in slabs along x to keep memory modest
    for i0 in range(0, len(xs), 40):
        X, Y, Z = np.meshgrid(xs[i0:i0 + 40], ys, zs, indexing='ij')
        P = np.stack([X, Y, Z], -1)
        vol[i0:i0 + 40] = hand_sdf(P)
    # flat underside where it touches the table
    vol = np.maximum(vol, -(zs[None, None, :] - 0.0))
    verts, faces, _, _ = measure.marching_cubes(vol, 0.0, spacing=(step, step, step))
    verts += np.array([x0, y0, z0], np.float32)
    return verts, faces


# ------------------------------------------------------------------ blender scene
def srgb_to_linear(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


def setup_scene(verts, faces):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 24 if PREVIEW else 40
    scene.cycles.use_denoising = True
    scene.render.film_transparent = True
    scene.view_settings.view_transform = 'Standard'

    world = bpy.data.worlds.new('w')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs[0].default_value = (1.0, 0.95, 0.97, 1)
    bg.inputs[1].default_value = 0.12

    # hand mesh (design y points down the screen, Blender y points up)
    v = [(x * SCALE, -y * SCALE, z * SCALE) for x, y, z in verts]
    f = [tuple(int(i) for i in tri[::-1]) for tri in faces]
    me = bpy.data.meshes.new('hand')
    me.from_pydata(v, [], f)
    me.update()
    for p in me.polygons:
        p.use_smooth = True
    hand = bpy.data.objects.new('hand', me)
    scene.collection.objects.link(hand)
    sm = hand.modifiers.new('smooth', 'SMOOTH')
    sm.factor = 0.5
    sm.iterations = 2

    mat = bpy.data.materials.new('skin')
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes['Principled BSDF']
    bsdf.inputs['Roughness'].default_value = 0.48
    bsdf.inputs['Subsurface Weight'].default_value = 0.2
    bsdf.inputs['Subsurface Radius'].default_value = (1.0, 0.35, 0.18)
    bsdf.inputs['Subsurface Scale'].default_value = 0.12
    bsdf.inputs['Specular IOR Level'].default_value = 0.35
    # faint skin texture
    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 90
    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.04
    nt.links.new(noise.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    hand.data.materials.append(mat)

    # table that only keeps the shadow
    bpy.ops.mesh.primitive_plane_add(size=60, location=(4, -5, -0.001))
    plane = bpy.context.object
    plane.name = 'table'
    plane.is_shadow_catcher = True

    # soft key light from the upper left, gentle fill from the right
    def area(name, loc, size, power, color=(1, 1, 1)):
        ld = bpy.data.lights.new(name, 'AREA')
        ld.size = size
        ld.energy = power
        ld.color = color
        ob = bpy.data.objects.new(name, ld)
        ob.location = loc
        scene.collection.objects.link(ob)
        direction = -np.array(loc) + np.array([3.9, -5.0, 0])
        ob.rotation_euler = mathutils_track(direction)
        return ob
    area('key', (-2, 1, 13), 7, 1300, (1, 0.97, 0.94))
    area('fill', (10, -8, 9), 8, 250, (0.95, 0.96, 1))

    cam_data = bpy.data.cameras.new('cam')
    cam_data.type = 'ORTHO'
    cam = bpy.data.objects.new('cam', cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    return scene, mat, cam


def mathutils_track(direction):
    from mathutils import Vector
    return Vector(direction).to_track_quat('-Z', 'Y').to_euler()


def frame_whole_hand(scene, cam, px_per_unit):
    cx = HB['x'] + HB['w'] / 2
    cy = HB['y'] + HB['h'] / 2
    cam.location = (cx * SCALE, -cy * SCALE, 20)
    cam.rotation_euler = (0, 0, 0)
    cam.data.ortho_scale = max(HB['w'], HB['h']) * SCALE
    scene.render.resolution_x = int(HB['w'] * px_per_unit)
    scene.render.resolution_y = int(HB['h'] * px_per_unit)


def frame_close_up(scene, cam, px_per_unit):
    f = FINGERS[CLOSE['finger']]
    ln = f[3]
    top, bot = -ln - CLOSE['above'], -ln + CLOSE['below']
    cx, cy, _ = fpt(f, 0, (top + bot) / 2)
    cam.location = (cx * SCALE, -cy * SCALE, 20)
    cam.rotation_euler = (0, 0, -math.radians(f[2]))
    w, h = CLOSE['half_w'] * 2, bot - top
    cam.data.ortho_scale = max(w, h) * SCALE
    scene.render.resolution_x = int(w * px_per_unit)
    scene.render.resolution_y = int(h * px_per_unit)


def render_to(scene, path_webp):
    tmp = path_webp.replace('.webp', '.png')
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.filepath = tmp
    bpy.ops.render.render(write_still=True)
    Image.open(tmp).save(path_webp, 'WEBP', quality=88, method=6)
    if not PREVIEW:
        os.remove(tmp)


def main():
    os.makedirs(OUT, exist_ok=True)
    print('building mesh…', flush=True)
    verts, faces = build_mesh(4.0 if PREVIEW else 2.0)
    print(len(verts), 'verts', flush=True)
    scene, mat, cam = setup_scene(verts, faces)
    bsdf = mat.node_tree.nodes['Principled BSDF']
    tones = [ONLY] if ONLY is not None else range(len(SKINS))
    for n in tones:
        lin = srgb_to_linear(SKINS[n])
        bsdf.inputs['Base Color'].default_value = (*lin, 1)
        bsdf.inputs['Subsurface Radius'].default_value = (1.0, 0.35, 0.18)
        table = bpy.data.objects['table']
        table.hide_render = False
        frame_whole_hand(scene, cam, 0.8 if PREVIEW else 1.3)
        render_to(scene, os.path.join(OUT, f'hand-{n}.webp'))
        table.hide_render = True          # close-up: just the finger, the app adds its shadow
        frame_close_up(scene, cam, 2 if PREVIEW else 3.5)
        render_to(scene, os.path.join(OUT, f'finger-{n}.webp'))
        print('done', n, flush=True)


main()
