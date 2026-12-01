"""Wonder Room : cuire (bake) les textures procédurales en images, pour l'export glTF → three.js.

Le glTF n'exporte pas les nodes procéduraux (Noise, Voronoi, ColorRamp, Bump…) : seulement des
Image Texture branchées sur le Principled BSDF. Cet outil :

  1. trouve les matériaux dont Base Color, Roughness ou Normal sont branchées sur du procédural ;
  2. cuit chacune de ces entrées dans une image PNG (Cycles), rangée dans 3d_assets/textures/ ;
  3. branche les images à la place du procédural (le réseau procédural reste dans le matériau) ;
  4. « Revenir au procédural » rebranche le réseau d'origine pour le modifier, puis on recuit.

Un matériau ne se cuit que dans le .blend qui le possède : les matériaux des plantes, liés dans
scene.blend, se cuisent dans leur plant_<couleur>.blend.

Simulations de tissu (Cloth, Soft Body) : le glTF n'exporte pas non plus leur cache. « Cuire la
simulation » capture la forme du tissu toutes les N images en shape keys, les anime en fondu dans
l'action Plant_<couleur>_<état> (rangée en piste NLA) et désactive le modifier. « Supprimer la
cuisson » retire ces shape keys et réactive le modifier pour modifier la simulation.

Poids de la géométrie : signale les objets exportés au-dessus d'une limite de triangles (50 000
par défaut, comme le contrôle du push). « Alléger » ajoute un Decimate réglé pour passer dessous,
« Appliquer » l'applique pour alléger aussi le .blend.

Lumières : le glTF exporte Point, Spot et Sun, mais ni les Area ni la case Shadow. L'outil les
recopie automatiquement en propriétés de l'objet (wonder_shadow, wonder_area), que la page lit.

États de la plante : au lieu d'une action par état (Plant_<couleur>_<état>), on peut tout animer
sur la timeline et indiquer les images de début et de fin de idle, enter, active et exit
(propriétés frames_<état> de l'Empty). La page découpe les clips de la plante à ces images.

Utilisation : barre latérale de la vue 3D (N) → onglet « Wonder ».
Chargé automatiquement par scene.blend, ou : Text Editor → Open → ce fichier → Run Script.
Peut aussi s'installer comme add-on : Preferences → Add-ons → Install from Disk.
"""

bl_info = {
    "name": "Wonder Room – cuisson des textures",
    "author": "Wonder Room",
    "blender": (4, 2, 0),
    "location": "Vue 3D → barre latérale (N) → Wonder",
    "category": "Import-Export",
}

import json
import math
import os
import re

import bpy
from bpy_extras import anim_utils

PROP = "wonder_bake"        # propriété du matériau : branchements procéduraux d'origine (JSON)
PREFIX = "WB_"              # nodes ajoutés par l'outil
TEXTURE_DIR = "//textures"  # relatif au .blend : 3d_assets/textures/

# Entrées du Principled BSDF qu'on sait cuire, et comment.
PASSES = {
    "Base Color": {"type": "DIFFUSE", "suffix": "color", "colorspace": "sRGB"},
    "Roughness": {"type": "ROUGHNESS", "suffix": "roughness", "colorspace": "Non-Color"},
    "Normal": {"type": "NORMAL", "suffix": "normal", "colorspace": "Non-Color"},
}

SIM_TYPES = {"CLOTH", "SOFT_BODY"}  # modifiers de simulation qu'on sait cuire en shape keys
SIM_PREFIX = "sim_"                  # shape keys créées par l'outil : sim_0001, sim_0003…
STATES = ("idle", "enter", "active", "exit")
LOOPING_STATES = ("idle", "active")  # états qui tournent en continu : leur fin est réglable
# Comment se termine idle / active dans la page (propriété mode_<état> de l'Empty, lue par Plant.js).
LOOP_MODES = (
    ("hold", "S'arrêter sur la dernière image", "Joue une fois et reste sur la dernière image"),
    ("pingpong", "Aller-retour", "Va jusqu'au bout, revient en arrière, et recommence"),
    ("repeat", "Boucler", "Recommence au début (saut visible si la fin ne ressemble pas au début)"),
)


# --- Analyse des matériaux ---------------------------------------------------------------

def principled(mat):
    """Le Principled BSDF branché sur la sortie active du matériau, ou None."""
    if not mat or not mat.use_nodes:
        return None
    for node in mat.node_tree.nodes:
        if node.type == "OUTPUT_MATERIAL" and node.is_active_output:
            links = node.inputs["Surface"].links
            if links and links[0].from_node.type == "BSDF_PRINCIPLED":
                return links[0].from_node
    return None


def exportable(socket):
    """Vrai si l'entrée est vide ou branchée d'une façon que le glTF sait exporter."""
    if not socket.links:
        return True
    node = socket.links[0].from_node
    if node.type == "TEX_IMAGE":
        return True
    if node.type == "NORMAL_MAP":
        color = node.inputs["Color"].links
        return not color or color[0].from_node.type == "TEX_IMAGE"
    return False


def inputs_to_bake(mat):
    """Noms des entrées procédurales à cuire (après retour au procédural si déjà cuit)."""
    bsdf = principled(mat)
    if not bsdf:
        return []
    if PROP in mat:
        return list(json.loads(mat[PROP])["links"])
    return [name for name in PASSES if not exportable(bsdf.inputs[name])]


def is_local(id_data):
    return id_data.library is None and id_data.override_library is None


def scene_materials(scene):
    """{matériau: [objets maillés visibles qui l'utilisent]} pour toute la scène."""
    users = {}
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        for slot in obj.material_slots:
            if slot.material:
                users.setdefault(slot.material, []).append(obj)
    return users


# --- Retour au procédural ----------------------------------------------------------------

def restore(mat):
    """Rebranche le réseau procédural d'origine et retire les nodes de l'outil."""
    if PROP not in mat:
        return False
    data = json.loads(mat[PROP])
    tree = mat.node_tree
    bsdf = tree.nodes.get(data["bsdf"])
    for input_name, (node_name, socket_id) in data["links"].items():
        node = tree.nodes.get(node_name)
        if not bsdf or not node:
            continue
        target = bsdf.inputs[input_name]
        for link in list(target.links):
            tree.links.remove(link)
        source = next((s for s in node.outputs if s.identifier == socket_id), None)
        if source:
            tree.links.new(source, target)
    for node in [n for n in tree.nodes if n.name.startswith(PREFIX)]:
        tree.nodes.remove(node)
    del mat[PROP]
    return True


# --- Cuisson -----------------------------------------------------------------------------

def ensure_uv(context, obj):
    """Ajoute des UV (Smart UV Project) aux objets qui n'en ont pas."""
    if obj.data.uv_layers:
        return False
    context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(island_margin=0.02)
    bpy.ops.object.mode_set(mode="OBJECT")
    return True


def bake_material(context, mat, obj, size, report):
    tree = mat.node_tree
    bsdf = principled(mat)
    to_bake = inputs_to_bake(mat)
    restore(mat)  # si déjà cuit : on repart du procédural

    blend = os.path.splitext(os.path.basename(bpy.data.filepath))[0] or "sans_nom"
    folder = bpy.path.abspath(TEXTURE_DIR)
    os.makedirs(folder, exist_ok=True)

    # Cycles cuit dans le node Image Texture « actif » de CHAQUE matériau de l'objet :
    # les autres matériaux de l'objet reçoivent une petite image temporaire.
    dummy = bpy.data.images.new(PREFIX + "temp", 8, 8)
    temp_nodes = []
    for slot in obj.material_slots:
        other = slot.material
        if other and other != mat and other.use_nodes:
            node = other.node_tree.nodes.new("ShaderNodeTexImage")
            node.image = dummy
            other.node_tree.nodes.active = node
            temp_nodes.append((other, node))

    # Seul cet objet est sélectionné et actif pendant la cuisson.
    for o in context.view_layer.objects:
        o.select_set(False)
    obj.select_set(True)
    context.view_layer.objects.active = obj

    baked = {}
    try:
        for i, input_name in enumerate(to_bake):
            spec = PASSES[input_name]
            name = f"{blend}_{mat.name}_{spec['suffix']}"
            image = bpy.data.images.get(name) or bpy.data.images.new(name, size, size, alpha=False)
            if tuple(image.size) != (size, size):
                image.scale(size, size)
            image.colorspace_settings.name = spec["colorspace"]

            node = tree.nodes.new("ShaderNodeTexImage")
            node.name = node.label = f"{PREFIX}{spec['suffix']}"
            node.image = image
            node.location = (bsdf.location.x - 600, bsdf.location.y - 300 * i)
            tree.nodes.active = node

            kwargs = {"type": spec["type"], "margin": 16, "use_clear": True}
            if spec["type"] == "DIFFUSE":
                kwargs["pass_filter"] = {"COLOR"}  # la couleur seule, sans éclairage
            if spec["type"] == "NORMAL":
                kwargs["normal_space"] = "TANGENT"  # ce qu'attend le glTF
            bpy.ops.object.bake(**kwargs)

            path = os.path.join(folder, name + ".png")
            image.filepath_raw = path
            image.file_format = "PNG"
            image.save()
            image.filepath = bpy.path.relpath(path)
            baked[input_name] = node
    finally:
        for other, node in temp_nodes:
            other.node_tree.nodes.remove(node)
        bpy.data.images.remove(dummy)

    # Mémoriser les branchements procéduraux, puis brancher les images à leur place.
    links = {}
    for input_name, node in baked.items():
        target = bsdf.inputs[input_name]
        old = target.links[0]
        links[input_name] = [old.from_node.name, old.from_socket.identifier]
        tree.links.remove(old)
        if input_name == "Normal":
            normal_map = tree.nodes.new("ShaderNodeNormalMap")
            normal_map.name = normal_map.label = PREFIX + "normal_map"
            normal_map.location = (node.location.x + 300, node.location.y)
            tree.links.new(node.outputs["Color"], normal_map.inputs["Color"])
            tree.links.new(normal_map.outputs["Normal"], target)
        else:
            tree.links.new(node.outputs["Color"], target)
    mat[PROP] = json.dumps({"bsdf": bsdf.name, "links": links})
    report.append(f"{mat.name} : {', '.join(baked)} → textures/{blend}_{mat.name}_*.png")


def bake_scene(context, size):
    """Cuit tous les matériaux procéduraux locaux de la scène. Renvoie (cuits, ignorés)."""
    scene = context.scene
    if context.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    saved = {
        "engine": scene.render.engine,
        "samples": scene.cycles.samples,
        "selected": [o for o in context.selected_objects],
        "active": context.view_layer.objects.active,
    }
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 16  # suffisant pour des couleurs et des normales sans bruit d'éclairage

    done, skipped = [], []
    try:
        for mat, objects in scene_materials(scene).items():
            if not inputs_to_bake(mat):
                continue
            if not is_local(mat):
                source = mat.library.filepath if mat.library else "un autre fichier"
                skipped.append(f"{mat.name} : lié depuis {bpy.path.basename(source)}, à cuire dans ce fichier-là")
                continue
            visible = [o for o in objects if o.visible_get() and is_local(o.data)]
            if not visible:
                skipped.append(f"{mat.name} : aucun objet visible et modifiable ne l'utilise")
                continue
            if len({o.data for o in objects}) > 1:
                skipped.append(f"{mat.name} : partagé par plusieurs objets, cuit avec les UV de « {visible[0].name} » seulement")
            obj = visible[0]
            if ensure_uv(context, obj):
                done.append(f"{obj.name} : UV créées automatiquement (Smart UV Project)")
            bake_material(context, mat, obj, size, done)
    finally:
        scene.render.engine = saved["engine"]
        scene.cycles.samples = saved["samples"]
        for o in context.view_layer.objects:
            o.select_set(o in saved["selected"])
        context.view_layer.objects.active = saved["active"]
    return done, skipped


# --- Poids de la géométrie -----------------------------------------------------------------
# Un maillage très dense alourdit tout : le .blend et le glb (push lents), le chargement de la
# page et l'affichage. On compte les triangles tels qu'exportés (modifiers compris).

DECIMATE = PREFIX + "decimate"  # modifier Decimate ajouté par « Alléger »


def export_meshes(scene):
    """Les objets maillés exportés : ceux de la collection EXPORT (ou toute la scène sans elle)."""
    col = bpy.data.collections.get("EXPORT")
    return [o for o in (col.all_objects if col else scene.objects) if o.type == "MESH"]


def triangle_count(mesh):
    return len(mesh.loops) - 2 * len(mesh.polygons)  # un polygone à n côtés = n - 2 triangles


def fmt(n):
    return f"{n:,}".replace(",", " ")


def weight_report(context, limit):
    """Analyse du poids. Renvoie un dict :
      total   : triangles exportés au total ;
      heavy   : [(objet, triangles exportés)] au-dessus de la limite, du plus lourd au plus léger ;
      to_apply: [(objet, triangles du maillage d'origine)] allégés par un Decimate pas encore appliqué
                (le glb est léger, mais le .blend garde le maillage lourd) ;
      orphans : [(maillage, triangles)] lourds et utilisés par aucun objet (gardés dans le .blend).
    """
    depsgraph = context.evaluated_depsgraph_get()
    total, heavy, to_apply = 0, [], []
    for obj in export_meshes(context.scene):
        count = triangle_count(obj.evaluated_get(depsgraph).data)
        total += count
        if count > limit:
            heavy.append((obj, count))
        elif obj.modifiers.get(DECIMATE) and triangle_count(obj.data) > limit:
            to_apply.append((obj, triangle_count(obj.data)))
    orphans = [(m, triangle_count(m)) for m in bpy.data.meshes
               if m.users == 0 and is_local(m) and triangle_count(m) > limit]
    heavy.sort(key=lambda row: -row[1])
    return {"total": total, "heavy": heavy, "to_apply": to_apply, "orphans": orphans}


def source_file(obj):
    """Le fichier d'où vient le maillage, s'il est lié (plante), sinon None."""
    lib = obj.data.library or (obj.data.override_library and obj.data.override_library.reference.library)
    return bpy.path.basename(lib.filepath) if lib else None


def decimate(context, obj, limit):
    """Ajoute (ou règle) un Decimate pour passer sous la limite. Renvoie le ratio."""
    mod = obj.modifiers.get(DECIMATE)
    if mod:
        mod.show_viewport = False  # mesurer sans lui
    context.view_layer.update()
    count = triangle_count(obj.evaluated_get(context.evaluated_depsgraph_get()).data)
    if not mod:
        mod = obj.modifiers.new(DECIMATE, "DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = max(0.001, min(1.0, 0.95 * limit / max(count, 1)))  # 5 % de marge
    mod.show_viewport = mod.show_render = True
    return mod.ratio


# --- Lumières : ce que le glTF n'exporte pas -------------------------------------------------
# Le glTF exporte Point, Spot et Sun, mais ni les Area ni la case Shadow. On recopie ces réglages
# en propriétés personnalisées de l'objet lumière : elles partent dans les extras du nœud, et
# App.js les lit (wonder_shadow → ombres, wonder_area → RectAreaLight). La copie est automatique
# à chaque changement (handler ci-dessous), tant que l'outil est chargé.

LIGHT_SHADOW = "wonder_shadow"
LIGHT_AREA = "wonder_area"
LIGHT_ANIM = "wonder_light_anim"


def area_settings(obj):
    """Taille (échelle de l'objet comprise), couleur et intensité three.js d'une Area light."""
    light = obj.data
    sx, sy, _ = obj.matrix_world.to_scale()
    rectangle = light.shape in {"RECTANGLE", "ELLIPSE"}
    width = light.size * sx
    height = (light.size_y if rectangle else light.size) * sy
    if light.shape in {"DISK", "ELLIPSE"}:
        # three.js n'a que des rectangles : on garde la même surface (π·r² = côté²).
        k = math.sqrt(math.pi) / 2
        width, height = width * k, height * k
    # Comme le reste de l'export (éclairage « Standard ») : puissance en W → intensité sans 683.
    # Une surface qui émet d'un côté : puissance = intensité × surface × π.
    intensity = light.energy / (math.pi * max(width * height, 1e-6))
    return {
        "width": round(width, 5),
        "height": round(height, 5),
        "color": [round(c, 5) for c in light.color],
        "intensity": round(intensity, 5),
    }


def three_intensity(obj, energy):
    """Puissance Blender (W) → intensité three.js, comme l'export « Standard » (sans le facteur 683)."""
    light = obj.data
    if light.type == "SUN":
        return energy  # W/m² → lux
    if light.type == "AREA":
        area = area_settings(obj)
        return energy / (math.pi * max(area["width"] * area["height"], 1e-6))
    return energy / (4 * math.pi)  # Point et Spot : W → candela


def light_actions(light):
    """[(action, slot)] qui animent les réglages de la lampe : action active et pistes NLA."""
    ad = light.animation_data
    if not ad:
        return []
    found = [(ad.action, ad.action_slot)] if ad.action else []
    for track in ad.nla_tracks:
        found += [(s.action, s.action_slot) for s in track.strips if s.action]
    return found


def light_animation(obj):
    """Puissance et couleur animées, échantillonnées à chaque image, par action :
    {"Plant_red_active": {"times": [s…], "intensity": [...], "color": [r, g, b, r, g, b…]}}.
    Le glTF ne les exporte pas pour three.js ; App.js les ajoute au clip du même nom.
    """
    scene = bpy.context.scene
    fps = scene.render.fps / scene.render.fps_base
    result = {}
    for action, slot in light_actions(obj.data):
        bag = anim_utils.action_get_channelbag_for_slot(action, slot) if slot else None
        if not bag:
            continue
        energy = bag.fcurves.find("energy")
        color = [bag.fcurves.find("color", index=i) for i in range(3)]
        if not energy and not any(color):
            continue
        start, end = (int(round(f)) for f in action.frame_range)
        frames = range(start, end + 1)
        track = {"times": [round((f - start) / fps, 5) for f in frames]}
        if energy:
            track["intensity"] = [round(three_intensity(obj, energy.evaluate(f)), 5) for f in frames]
        if any(color):
            track["color"] = [round(fc.evaluate(f) if fc else obj.data.color[i], 5)
                              for f in frames for i, fc in enumerate(color)]
        result[action.name] = track
    return result


def plain(value):
    """Une propriété personnalisée en valeur Python ordinaire (pour comparer)."""
    if hasattr(value, "to_dict"):
        return value.to_dict()
    if hasattr(value, "to_list"):
        return value.to_list()
    return value


def deep_plain(value):
    value = plain(value)
    if isinstance(value, dict):
        return {k: deep_plain(v) for k, v in value.items()}
    if isinstance(value, list):
        return [deep_plain(v) for v in value]
    return value


def sync_light(obj):
    """Écrit wonder_shadow / wonder_area sur l'objet lumière, seulement si ça a changé.

    Une lumière d'une plante est, dans scene.blend, une override : ses propriétés s'écrivent sur
    l'override (enregistrée dans scene.blend), à partir des réglages lus dans le fichier de la plante.
    """
    if obj.type != "LIGHT" or obj.library is not None:  # lié sans override : lecture seule
        return False
    wanted = {LIGHT_SHADOW: bool(obj.data.use_shadow)}
    if obj.data.type == "AREA":
        wanted[LIGHT_AREA] = area_settings(obj)
    animation = light_animation(obj)
    if animation:
        wanted[LIGHT_ANIM] = animation
    # (n'est plus une Area, n'est plus animée : la propriété est retirée)
    return write_props(obj, wanted, (LIGHT_SHADOW, LIGHT_AREA, LIGHT_ANIM))


def write_props(obj, wanted, managed):
    """Écrit les propriétés `wanted` qui ont changé, retire celles de `managed` qui n'y sont plus.
    N'écrire que ce qui change évite de relancer le handler en boucle."""
    changed = False
    for key, value in wanted.items():
        if deep_plain(obj.get(key)) != value:
            obj[key] = value
            changed = True
    for key in managed:
        if key in obj and key not in wanted:
            del obj[key]
            changed = True
    return changed


# --- États des plantes : images de début et de fin -------------------------------------------
# Deux façons d'animer une plante :
#   - une action par état, nommée Plant_<couleur>_<état> (le système d'origine) ;
#   - tout sur la timeline (une ou plusieurs actions, nom libre), et les images de chaque état
#     indiquées sur l'Empty : frames_idle = [début, fin], frames_enter, frames_active, frames_exit.
#     La page découpe alors les clips de la plante à ces images.
# Le glTF fait commencer chaque clip à 0 sur la première image de son action : l'outil note donc
# la première image de chaque action (wonder_clips) et les images par seconde (wonder_fps).

FRAMES_PREFIX = "frames_"
PLANT_CLIPS = "wonder_clips"
PLANT_FPS = "wonder_fps"
PLANT_NAME = re.compile(r"^Plant_[a-z]+$")  # l'Empty racine, pas un enfant comme Plant_red_stem


def frames_prop(state):
    return FRAMES_PREFIX + state


def state_frames(root):
    """{état: (début, fin)} des états dont les images sont indiquées."""
    frames = {}
    for state in STATES:
        value = root.get(frames_prop(state))
        if value is not None and len(value) == 2:
            frames[state] = (int(value[0]), int(value[1]))
    return frames


def is_ranged(root):
    return any(frames_prop(state) in root for state in STATES)


def plant_actions(root):
    """Les actions qui animent la plante : l'Empty, ses descendants, leurs données, leurs shape keys."""
    actions = set()
    for obj in (root, *root.children_recursive):
        data = obj.data
        for owner in (obj, data, getattr(data, "shape_keys", None)):
            ad = getattr(owner, "animation_data", None) if owner is not None else None
            if not ad:
                continue
            if ad.action:
                actions.add(ad.action)
            for track in ad.nla_tracks:
                actions.update(strip.action for strip in track.strips if strip.action)
    return sorted(actions, key=lambda action: action.name)


def sync_plant(root):
    """Écrit wonder_clips / wonder_fps sur l'Empty d'une plante découpée par images."""
    if root.library is not None:
        return False
    wanted = {}
    if is_ranged(root):
        scene = bpy.context.scene
        wanted[PLANT_CLIPS] = {a.name: int(round(a.frame_range[0])) for a in plant_actions(root)}
        wanted[PLANT_FPS] = round(scene.render.fps / scene.render.fps_base, 5)
    return write_props(root, wanted, (PLANT_CLIPS, PLANT_FPS))


def wonder_sync(*_args):
    """Handler (après chaque changement) et timer : lumières et plantes découpées par images."""
    screen = bpy.context.screen
    if screen and screen.is_animation_playing:
        return None  # pendant la lecture, les valeurs animées changent à chaque image : on attend
    for obj in bpy.data.objects:
        if obj.type == "LIGHT":
            sync_light(obj)
        elif obj.type == "EMPTY" and PLANT_NAME.match(obj.name):
            sync_plant(obj)
    return None  # pour bpy.app.timers : ne pas relancer


# --- Simulation de tissu → shape keys ------------------------------------------------------

def sim_modifier(obj):
    """Le premier modifier Cloth ou Soft Body de l'objet, ou None."""
    if not obj or obj.type != "MESH":
        return None
    return next((m for m in obj.modifiers if m.type in SIM_TYPES), None)


def plant_root(obj):
    """L'Empty Plant_<couleur> dont l'objet est un descendant (ou l'Empty lui-même), ou None."""
    while obj:
        if obj.type == "EMPTY" and PLANT_NAME.match(obj.name):
            return obj
        obj = obj.parent
    return None


def sim_key_count(obj):
    key = obj.data.shape_keys if obj and obj.type == "MESH" else None
    return sum(kb.name.startswith(SIM_PREFIX) for kb in key.key_blocks) if key else 0


def clear_sim(obj):
    """Retire les shape keys sim_*, leurs courbes et leur piste NLA, et réactive la simulation."""
    key = obj.data.shape_keys
    removed = 0
    if key:
        ad = key.animation_data
        if ad:
            used = []
            if ad.action:
                used.append((ad.action, ad.action_slot))
            for track in ad.nla_tracks:
                used += [(s.action, s.action_slot) for s in track.strips if s.action]
            for action, slot in used:
                bag = anim_utils.action_get_channelbag_for_slot(action, slot) if slot else None
                if bag:
                    for fc in [fc for fc in bag.fcurves if f'["{SIM_PREFIX}' in fc.data_path]:
                        bag.fcurves.remove(fc)
            # Retirer seulement les pistes devenues vides (une animation de shape keys faite à la
            # main, dans une autre piste ou la même action, est conservée).
            for track in list(ad.nla_tracks):
                empty = True
                for strip in track.strips:
                    bag = anim_utils.action_get_channelbag_for_slot(strip.action, strip.action_slot) \
                        if strip.action and strip.action_slot else None
                    if bag and len(bag.fcurves):
                        empty = False
                if empty:
                    ad.nla_tracks.remove(track)
            if ad.action:
                bag = anim_utils.action_get_channelbag_for_slot(ad.action, ad.action_slot) if ad.action_slot else None
                if not bag or not len(bag.fcurves):
                    ad.action = None
        for kb in [kb for kb in key.key_blocks if kb.name.startswith(SIM_PREFIX)]:
            obj.shape_key_remove(kb)
            removed += 1
        if len(key.key_blocks) <= 1:  # il ne reste que Basis : plus besoin de shape keys
            obj.shape_key_clear()
    for mod in obj.modifiers:
        if mod.type in SIM_TYPES:
            mod.show_viewport = mod.show_render = True
    return removed


def set_loop_mode(root, state, mode):
    """Écrit mode_<état> sur l'Empty de la plante (exporté en extras, lu par Plant.js)."""
    if state not in LOOPING_STATES or not is_local(root):
        return None
    prop = f"mode_{state}"
    root[prop] = mode
    root.id_properties_ui(prop).update(
        description="Fin du clip dans la page : hold (reste sur la dernière image), pingpong (aller-retour), repeat (boucle)"
    )
    return f"{root.name}.{prop} = {mode}"


def bake_sim(context, obj, state, step, mode="hold"):
    """Capture la simulation en shape keys et les anime dans l'action Plant_<couleur>_<état>."""
    scene = context.scene
    sim = sim_modifier(obj)
    root = plant_root(obj)
    if not sim:
        raise RuntimeError(f"« {obj.name} » n'a pas de modifier Cloth ou Soft Body.")
    if not root:
        raise RuntimeError(f"« {obj.name} » doit être un enfant (direct ou non) de l'Empty Plant_<couleur>.")
    if not is_local(obj.data):
        raise RuntimeError(f"« {obj.name} » est lié depuis un autre fichier : cuis-le dans ce fichier-là.")
    action_name = f"{root.name}_{state}"

    clear_sim(obj)  # repartir de la simulation (recuisson)

    # Les modifiers APRÈS la simulation (ex. Subdivision) changeraient le nombre de sommets :
    # on les coupe pendant la capture. Ceux AVANT doivent être appliqués (voir l'erreur plus bas).
    index = list(obj.modifiers).index(sim)
    after = [m for m in obj.modifiers[index + 1:] if m.show_viewport]
    for mod in after:
        mod.show_viewport = False

    start, end = sim.point_cache.frame_start, sim.point_cache.frame_end
    count = len(obj.data.vertices)
    saved_frame = scene.frame_current
    shapes = []
    try:
        # Un tissu se calcule de proche en proche : on passe par TOUTES les images depuis le début.
        for frame in range(start, end + 1):
            scene.frame_set(frame)
            if (frame - start) % step and frame != end:
                continue
            evaluated = obj.evaluated_get(context.evaluated_depsgraph_get())
            mesh = evaluated.to_mesh()
            if len(mesh.vertices) != count:
                evaluated.to_mesh_clear()
                raise RuntimeError(
                    f"« {obj.name} » change de nombre de sommets pendant la simulation : applique les "
                    "modifiers placés AVANT le Cloth (ex. Subdivision), puis recuis."
                )
            coords = [0.0] * (count * 3)
            mesh.vertices.foreach_get("co", coords)
            evaluated.to_mesh_clear()
            shapes.append((frame, coords))
    finally:
        for mod in after:
            mod.show_viewport = True
        scene.frame_set(saved_frame)

    # Une shape key par image capturée (coordonnées locales, relatives à Basis).
    if not obj.data.shape_keys:
        obj.shape_key_add(name="Basis", from_mix=False)
    key = obj.data.shape_keys
    blocks = []
    for frame, coords in shapes:
        block = obj.shape_key_add(name=f"{SIM_PREFIX}{frame:04d}", from_mix=False)
        block.data.foreach_set("co", coords)
        block.value = 0.0
        blocks.append((frame, block))

    # La simulation a fini son travail : ce sont maintenant les shape keys qui déforment le tissu.
    sim.show_viewport = sim.show_render = False

    # Animation : chaque shape key monte à 1 sur son image et redescend à 0 sur les voisines,
    # en ligne droite : le tissu passe en fondu d'une forme capturée à la suivante.
    action = bpy.data.actions.get(action_name) or bpy.data.actions.new(action_name)
    ad = key.animation_data_create()
    ad.action = action  # crée au besoin un slot « Key » dans l'action (actions à slots)
    frames = [frame for frame, _ in blocks]
    for i, (frame, block) in enumerate(blocks):
        points = [(frame, 1.0)]
        if i > 0:
            points.insert(0, (frames[i - 1], 0.0))
        if i < len(blocks) - 1:
            points.append((frames[i + 1], 0.0))
        for at, value in points:
            block.value = value
            block.keyframe_insert("value", frame=at)
        block.value = 0.0
    bag = anim_utils.action_get_channelbag_for_slot(action, ad.action_slot)
    for fc in bag.fcurves:
        if f'["{SIM_PREFIX}' in fc.data_path:
            for point in fc.keyframe_points:
                point.interpolation = "LINEAR"

    # Ranger l'action dans une piste NLA muette, comme les autres actions des plantes.
    slot = ad.action_slot
    track = ad.nla_tracks.new()
    track.name = action.name
    strip = track.strips.new(action.name, int(frames[0]), action)
    strip.action_slot = slot
    track.mute = True
    ad.action = None
    # Découpe par images : la fin des clips se règle dans « États de la plante », pas ici.
    loop = None if is_ranged(root) else set_loop_mode(root, state, mode)
    return (f"{obj.name} : {len(blocks)} shape keys (images {start} à {end}, pas de {step}) → {action.name}"
            + (f" ; {loop}" if loop else ""))


# --- Interface -----------------------------------------------------------------------------

def report_lines(operator, title, done, skipped):
    for line in done:
        operator.report({"INFO"}, line)
    for line in skipped:
        operator.report({"WARNING"}, line)
    operator.report({"INFO"}, f"{title} : {len(done)} fait(s), {len(skipped)} ignoré(s)")


class WONDER_OT_bake(bpy.types.Operator):
    bl_idname = "wonder.bake_textures"
    bl_label = "Cuire les textures procédurales"
    bl_description = "Cuit Base Color, Roughness et Normal procédurales en PNG et les branche pour l'export glTF"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        if not bpy.data.filepath:
            self.report({"ERROR"}, "Enregistre d'abord le .blend : les textures sont rangées à côté de lui.")
            return {"CANCELLED"}
        done, skipped = bake_scene(context, context.scene.wonder_bake_size)
        report_lines(self, "Cuisson", done, skipped)
        return {"FINISHED"}


class WONDER_OT_restore(bpy.types.Operator):
    bl_idname = "wonder.restore_procedural"
    bl_label = "Revenir au procédural"
    bl_description = "Rebranche les nodes procéduraux d'origine (pour les modifier), puis recuire avant l'export"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        mats = [m for m in bpy.data.materials if is_local(m) and PROP in m]
        for mat in mats:
            restore(mat)
        self.report({"INFO"}, f"{len(mats)} matériau(x) remis en procédural")
        return {"FINISHED"}


class WONDER_OT_bake_export(bpy.types.Operator):
    bl_idname = "wonder.bake_and_export"
    bl_label = "Cuire + Export All"
    bl_description = "Cuit les textures procédurales puis lance Export All sur la collection EXPORT"
    bl_options = {"REGISTER"}

    @classmethod
    def poll(cls, context):
        col = bpy.data.collections.get("EXPORT")
        return col is not None and len(col.exporters) > 0

    def execute(self, context):
        result = bpy.ops.wonder.bake_textures()
        if "FINISHED" not in result:
            return {"CANCELLED"}
        wonder_sync()
        export = bpy.data.collections["EXPORT"]
        layer =context.view_layer.layer_collection.children.get("EXPORT")
        if layer:
            context.view_layer.active_layer_collection = layer
        with context.temp_override(collection=export):
            bpy.ops.collection.export_all()
        heavy = weight_report(context, context.scene.wonder_tri_limit)["heavy"]
        for obj, count in heavy:
            self.report({"WARNING"}, f"{obj.name} : {fmt(count)} triangles, trop lourd (Wonder → Poids → Alléger)")
        self.report({"INFO"}, "Cuisson et export terminés" + (f", {len(heavy)} objet(s) trop lourd(s)" if heavy else ""))
        return {"FINISHED"}


class WONDER_PT_bake(bpy.types.Panel):
    bl_label = "Textures pour three.js"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Wonder"

    def draw(self, context):
        layout = self.layout
        users = scene_materials(context.scene)
        todo = [m for m in users if is_local(m) and PROP not in m and inputs_to_bake(m)]
        baked = [m for m in users if is_local(m) and PROP in m]
        elsewhere = [m for m in users if not is_local(m) and inputs_to_bake(m)]

        col = layout.column(align=True)
        col.label(text=f"À cuire : {len(todo)}", icon="ERROR" if todo else "CHECKMARK")
        for mat in todo:
            col.label(text=f"   {mat.name} ({', '.join(inputs_to_bake(mat))})")
        col.label(text=f"Déjà cuits : {len(baked)}", icon="IMAGE_DATA")
        if elsewhere:
            col.label(text=f"Liés, à cuire dans leur fichier : {len(elsewhere)}", icon="LINKED")
            for mat in elsewhere:
                col.label(text=f"   {mat.name} ← {bpy.path.basename(mat.library.filepath) if mat.library else '?'}")

        layout.prop(context.scene, "wonder_bake_size")
        layout.operator(WONDER_OT_bake.bl_idname, icon="RENDER_STILL")
        layout.operator(WONDER_OT_restore.bl_idname, icon="NODETREE")
        if bpy.data.collections.get("EXPORT"):
            layout.operator(WONDER_OT_bake_export.bl_idname, icon="EXPORT")


class WONDER_OT_decimate(bpy.types.Operator):
    bl_idname = "wonder.decimate"
    bl_label = "Alléger"
    bl_description = ("Ajoute un modifier Decimate réglé pour passer sous la limite de triangles. "
                      "Vérifie la forme, puis « Appliquer » pour alléger aussi le .blend")
    bl_options = {"REGISTER", "UNDO"}

    object_name: bpy.props.StringProperty()

    def execute(self, context):
        obj = bpy.data.objects.get(self.object_name)
        if not obj or obj.type != "MESH":
            self.report({"ERROR"}, f"Objet « {self.object_name} » introuvable")
            return {"CANCELLED"}
        if source_file(obj):
            self.report({"ERROR"}, f"{obj.name} vient de {source_file(obj)} : à alléger dans ce fichier-là")
            return {"CANCELLED"}
        ratio = decimate(context, obj, context.scene.wonder_tri_limit)
        self.report({"INFO"}, f"{obj.name} : Decimate {ratio:.3f}. Vérifie la forme, puis Appliquer.")
        return {"FINISHED"}


class WONDER_OT_apply_decimate(bpy.types.Operator):
    bl_idname = "wonder.apply_decimate"
    bl_label = "Appliquer"
    bl_description = "Applique le Decimate : le maillage lourd disparaît aussi du .blend (push plus rapide)"
    bl_options = {"REGISTER", "UNDO"}

    object_name: bpy.props.StringProperty()

    def execute(self, context):
        obj = bpy.data.objects.get(self.object_name)
        mod = obj and obj.modifiers.get(DECIMATE)
        if not mod:
            self.report({"ERROR"}, f"« {self.object_name} » n'a pas de modifier {DECIMATE}")
            return {"CANCELLED"}
        if obj.data.shape_keys:
            self.report({"ERROR"}, f"{obj.name} a des shape keys : Blender ne peut pas appliquer le Decimate")
            return {"CANCELLED"}
        if obj.data.users > 1:
            obj.data = obj.data.copy()  # maillage partagé : on n'allège que cet objet
        if context.mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        with context.temp_override(object=obj, active_object=obj):
            bpy.ops.object.modifier_apply(modifier=mod.name)
        self.report({"INFO"}, f"{obj.name} : {fmt(triangle_count(obj.data))} triangles. Enregistre, puis Export All.")
        return {"FINISHED"}


class WONDER_OT_purge(bpy.types.Operator):
    bl_idname = "wonder.purge_unused"
    bl_label = "Supprimer les données inutilisées"
    bl_description = "File → Clean Up → Purge Unused Data : retire du .blend ce qu'aucun objet n'utilise"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        before = len(bpy.data.meshes)
        bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=False, do_recursive=True)
        self.report({"INFO"}, f"{before - len(bpy.data.meshes)} maillage(s) inutilisé(s) supprimé(s). Enregistre.")
        return {"FINISHED"}


class WONDER_PT_weight(bpy.types.Panel):
    bl_label = "Poids de la géométrie"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Wonder"

    def draw(self, context):
        layout = self.layout
        limit = context.scene.wonder_tri_limit
        report = weight_report(context, limit)
        layout.prop(context.scene, "wonder_tri_limit")

        col = layout.column(align=True)
        col.label(text=f"Exporté : {fmt(report['total'])} triangles")
        if not report["heavy"]:
            col.label(text="Aucun objet trop lourd", icon="CHECKMARK")
        for obj, count in report["heavy"]:
            row = col.row(align=True)
            row.label(text=f"{obj.name} : {fmt(count)}", icon="ERROR")
            source = source_file(obj)
            if source:
                row.label(text=f"← {source}", icon="LINKED")
            else:
                row.operator(WONDER_OT_decimate.bl_idname, text="Alléger").object_name = obj.name

        if report["to_apply"]:
            col = layout.column(align=True)
            col.label(text="Allégés dans le glb, encore lourds dans le .blend :", icon="INFO")
            for obj, count in report["to_apply"]:
                row = col.row(align=True)
                row.label(text=f"{obj.name} : {fmt(count)}")
                row.operator(WONDER_OT_apply_decimate.bl_idname).object_name = obj.name

        if report["orphans"]:
            col = layout.column(align=True)
            col.label(text=f"Maillages lourds inutilisés : {len(report['orphans'])}", icon="ORPHAN_DATA")
            for mesh, count in report["orphans"]:
                col.label(text=f"   {mesh.name} : {fmt(count)}")
            col.operator(WONDER_OT_purge.bl_idname, icon="TRASH")


class WONDER_PT_lights(bpy.types.Panel):
    bl_label = "Lumières pour three.js"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Wonder"

    ICONS = {"POINT": "LIGHT_POINT", "SUN": "LIGHT_SUN", "SPOT": "LIGHT_SPOT", "AREA": "LIGHT_AREA"}

    def draw(self, context):
        layout = self.layout
        col = bpy.data.collections.get("EXPORT")
        lights = [o for o in (col.all_objects if col else context.scene.objects) if o.type == "LIGHT"]
        if not lights:
            layout.label(text="Aucune lumière dans EXPORT", icon="ERROR")
            return
        box = layout.column(align=True)
        for obj in lights:
            light = obj.data
            if obj.library is not None:
                box.label(text=f"{obj.name} : liée sans override, réglages non exportés", icon="ERROR")
                continue
            shadow = "ombre" if light.use_shadow else "sans ombre"
            if light.library:
                box.label(text=f"{obj.name} ← {bpy.path.basename(light.library.filepath)}", icon="LINKED")
            if light.type == "AREA":
                area = obj.get(LIGHT_AREA)
                size = f"{area['width']:.2f} × {area['height']:.2f} m" if area else "?"
                box.label(text=f"{obj.name} : Area {size}", icon=self.ICONS["AREA"])
                if light.use_shadow:
                    box.label(text="   ombre ignorée (three.js n'en fait pas pour les Area)", icon="INFO")
                if light.shape in {"DISK", "ELLIPSE"}:
                    box.label(text="   Disk/Ellipse → rectangle de même surface", icon="INFO")
            else:
                box.label(text=f"{obj.name} : {light.type.title()}, {shadow}", icon=self.ICONS.get(light.type, "LIGHT"))
            animation = obj.get(LIGHT_ANIM)
            if animation:
                box.label(text=f"   animée (puissance/couleur) : {', '.join(animation.keys())}", icon="ACTION")
                strangers = [name for name in animation.keys() if not (plant_root(obj) and name.startswith(plant_root(obj).name + "_"))]
                if strangers:
                    box.label(text="   doit être enfant de l'Empty Plant_<couleur> de ces actions !", icon="ERROR")
        if any(o.data.type == "POINT" and o.data.use_shadow for o in lights):
            layout.label(text="Ombre de Point = 6 rendus par image : à limiter", icon="INFO")


def panel_plant(context):
    """La plante à régler : celle de l'objet actif, sinon la seule du fichier (plant_<couleur>.blend)."""
    root = plant_root(context.active_object)
    if root:
        return root
    roots = [o for o in context.scene.objects if o.type == "EMPTY" and PLANT_NAME.match(o.name)]
    return roots[0] if len(roots) == 1 else None


def editable_plant(context, operator):
    root = panel_plant(context)
    if not root:
        operator.report({"ERROR"}, "Sélectionne un objet de la plante (Empty Plant_<couleur>)")
    elif not is_local(root):
        operator.report({"ERROR"}, f"{root.name} est liée : règle ses états dans son fichier plant_<couleur>.blend")
        root = None
    return root


def set_state_frames(root, state, start, end):
    prop = frames_prop(state)
    root[prop] = [int(start), int(max(start, end))]
    root.id_properties_ui(prop).update(
        description=f"Images de début et de fin de l'état {state} (lu par la page)", min=0, step=1,
    )


class WONDER_OT_state_define(bpy.types.Operator):
    bl_idname = "wonder.state_define"
    bl_label = "Définir"
    bl_description = "Indique les images de cet état (à partir de l'image courante), à ajuster ensuite"
    bl_options = {"REGISTER", "UNDO"}

    state: bpy.props.StringProperty()

    def execute(self, context):
        root = editable_plant(context, self)
        if not root:
            return {"CANCELLED"}
        start = context.scene.frame_current
        set_state_frames(root, self.state, start, start + 24)
        wonder_sync()
        return {"FINISHED"}


class WONDER_OT_state_frame(bpy.types.Operator):
    bl_idname = "wonder.state_frame"
    bl_label = "Image courante"
    bl_description = "Met l'image courante de la timeline comme début (ou fin) de cet état"
    bl_options = {"REGISTER", "UNDO"}

    state: bpy.props.StringProperty()
    end: bpy.props.BoolProperty()

    def execute(self, context):
        root = editable_plant(context, self)
        if not root or self.state not in state_frames(root):
            return {"CANCELLED"}
        start, end = state_frames(root)[self.state]
        frame = context.scene.frame_current
        if self.end:
            set_state_frames(root, self.state, min(start, frame), frame)
        else:
            set_state_frames(root, self.state, frame, max(end, frame))
        return {"FINISHED"}


class WONDER_OT_state_clear(bpy.types.Operator):
    bl_idname = "wonder.state_clear"
    bl_label = "Retirer"
    bl_description = "Retire cet état : la page le saute (comme une action absente)"
    bl_options = {"REGISTER", "UNDO"}

    state: bpy.props.StringProperty()

    def execute(self, context):
        root = editable_plant(context, self)
        if not root:
            return {"CANCELLED"}
        root.pop(frames_prop(self.state), None)
        wonder_sync()
        return {"FINISHED"}


class WONDER_OT_state_preview(bpy.types.Operator):
    bl_idname = "wonder.state_preview"
    bl_label = "Aperçu"
    bl_description = "Joue cet état en boucle dans la timeline (plage d'aperçu, sans toucher au début/fin de la scène)"

    state: bpy.props.StringProperty()

    def execute(self, context):
        root = panel_plant(context)
        frames = state_frames(root).get(self.state) if root else None
        if not frames:
            return {"CANCELLED"}
        scene = context.scene
        scene.use_preview_range = True
        scene.frame_preview_start, scene.frame_preview_end = frames
        scene.frame_set(frames[0])
        if not context.screen.is_animation_playing:
            bpy.ops.screen.animation_play()
        return {"FINISHED"}


class WONDER_OT_preview_stop(bpy.types.Operator):
    bl_idname = "wonder.preview_stop"
    bl_label = "Arrêter l'aperçu"
    bl_description = "Arrête la lecture et retire la plage d'aperçu"

    def execute(self, context):
        if context.screen.is_animation_playing:
            bpy.ops.screen.animation_cancel(restore_frame=False)
        context.scene.use_preview_range = False
        return {"FINISHED"}


class WONDER_OT_state_mode(bpy.types.Operator):
    bl_idname = "wonder.state_mode"
    bl_label = "Fin du clip"
    bl_description = "Comment se termine idle / active dans la page"
    bl_options = {"REGISTER", "UNDO"}

    state: bpy.props.StringProperty()
    mode: bpy.props.StringProperty()

    def execute(self, context):
        root = editable_plant(context, self)
        if not root:
            return {"CANCELLED"}
        set_loop_mode(root, self.state, self.mode)
        return {"FINISHED"}


class WONDER_PT_states(bpy.types.Panel):
    bl_label = "États de la plante"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Wonder"

    MODE_LABELS = {"hold": "Stop", "pingpong": "Aller-retour", "repeat": "Boucle"}
    DEFAULT_MODE = "repeat"  # PLANT_DEFAULTS de src/sceneContract.js

    def draw(self, context):
        layout = self.layout
        root = panel_plant(context)
        if not root:
            layout.label(text="Sélectionne un objet de la plante.", icon="INFO")
            return
        editable = is_local(root)
        frames = state_frames(root)
        layout.label(text=root.name, icon="OUTLINER_OB_EMPTY")
        if not editable:
            source = bpy.path.basename(root.override_library.reference.library.filepath) \
                if root.override_library and root.override_library.reference.library else "son fichier"
            layout.label(text=f"Liée : à régler dans {source}", icon="LINKED")
        if not frames:
            layout.label(text="Sans images : une action par état (Plant_x_idle…)", icon="INFO")

        for state in STATES:
            box = layout.box()
            row = box.row(align=True)
            prop = frames_prop(state)
            if state in frames:
                start, end = frames[state]
                if editable:
                    row.label(text=state)
                    row.prop(root, f'["{prop}"]', index=0, text="")
                    row.operator(WONDER_OT_state_frame.bl_idname, text="", icon="TIME").state = state
                    row.prop(root, f'["{prop}"]', index=1, text="")
                    op = row.operator(WONDER_OT_state_frame.bl_idname, text="", icon="TIME")
                    op.state, op.end = state, True
                    row.operator(WONDER_OT_state_preview.bl_idname, text="", icon="PLAY").state = state
                    row.operator(WONDER_OT_state_clear.bl_idname, text="", icon="X").state = state
                else:
                    row.label(text=f"{state} : images {start} à {end}")
                    row.operator(WONDER_OT_state_preview.bl_idname, text="", icon="PLAY").state = state
                if start > end:
                    box.label(text="Début après la fin !", icon="ERROR")
            else:
                row.label(text=f"{state} : —")
                if editable:
                    row.operator(WONDER_OT_state_define.bl_idname, icon="ADD").state = state
            # Fin du clip (idle et active tournent en continu) : pour les deux façons d'animer.
            if state in LOOPING_STATES and (state in frames or not frames):
                current = root.get(f"mode_{state}", self.DEFAULT_MODE)
                row = box.row(align=True)
                row.enabled = editable
                for mode, label in self.MODE_LABELS.items():
                    op = row.operator(WONDER_OT_state_mode.bl_idname, text=label, depress=(current == mode))
                    op.state, op.mode = state, mode

        if context.scene.use_preview_range:
            layout.operator(WONDER_OT_preview_stop.bl_idname, icon="PAUSE")
        if frames:
            col = layout.column(align=True)
            clips = root.get(PLANT_CLIPS)
            if not clips:
                col.label(text="Aucune action dans la plante : rien à découper", icon="ERROR")
            else:
                col.label(text="Actions découpées (première image) :", icon="ACTION")
                for name, first in clips.items():
                    col.label(text=f"   {name} ({first})")
            col.label(text="enter et exit : une fois. Une image peut finir un état et en commencer un autre.")


class WONDER_OT_sim_bake(bpy.types.Operator):
    bl_idname = "wonder.bake_simulation"
    bl_label = "Cuire la simulation"
    bl_description = ("Capture le tissu en shape keys toutes les N images, les anime dans l'action "
                      "Plant_<couleur>_<état> (piste NLA) et désactive le modifier de simulation")
    bl_options = {"REGISTER", "UNDO"}

    @classmethod
    def poll(cls, context):
        return sim_modifier(context.active_object) is not None

    def execute(self, context):
        if context.mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        scene = context.scene
        try:
            message = bake_sim(context, context.active_object, scene.wonder_sim_state, scene.wonder_sim_step,
                               scene.wonder_sim_mode)
        except RuntimeError as error:
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        self.report({"INFO"}, message)
        return {"FINISHED"}


class WONDER_OT_sim_clear(bpy.types.Operator):
    bl_idname = "wonder.clear_simulation"
    bl_label = "Supprimer la cuisson"
    bl_description = "Retire les shape keys sim_* et leur animation, et réactive la simulation pour la modifier"
    bl_options = {"REGISTER", "UNDO"}

    @classmethod
    def poll(cls, context):
        return sim_key_count(context.active_object) > 0

    def execute(self, context):
        removed = clear_sim(context.active_object)
        self.report({"INFO"}, f"{removed} shape keys retirées, simulation réactivée")
        return {"FINISHED"}


class WONDER_PT_sim(bpy.types.Panel):
    bl_label = "Simulation de tissu"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Wonder"

    def draw(self, context):
        layout = self.layout
        obj = context.active_object
        sim = sim_modifier(obj)
        baked = sim_key_count(obj)
        if not sim:
            layout.label(text="Sélectionne un objet avec un modifier Cloth.", icon="INFO")
            return
        root = plant_root(obj)
        col = layout.column(align=True)
        col.label(text=f"{obj.name} : {sim.name}", icon="MOD_CLOTH")
        col.label(text=f"Images {sim.point_cache.frame_start} à {sim.point_cache.frame_end}")
        ranged = root is not None and is_ranged(root)
        if ranged:
            # Plante découpée par images : le tissu joue là où il est sur la timeline.
            col.label(text="Plante découpée par images (États de la plante) :", icon="ACTION")
            col.label(text=f"   le tissu joue aux images {sim.point_cache.frame_start} à {sim.point_cache.frame_end}")
        elif root:
            col.label(text=f"Action : {root.name}_{context.scene.wonder_sim_state}", icon="ACTION")
        else:
            col.label(text="Pas enfant d'un Empty Plant_<couleur> !", icon="ERROR")
        if baked:
            col.label(text=f"Cuit : {baked} shape keys", icon="SHAPEKEY_DATA")
        if not ranged:
            layout.prop(context.scene, "wonder_sim_state")
            if context.scene.wonder_sim_state in LOOPING_STATES:
                layout.prop(context.scene, "wonder_sim_mode")
            else:
                layout.label(text="enter / exit : une fois, reste sur la dernière image")
        layout.prop(context.scene, "wonder_sim_step")
        layout.operator(WONDER_OT_sim_bake.bl_idname, icon="RENDER_ANIMATION")
        layout.operator(WONDER_OT_sim_clear.bl_idname, icon="TRASH")


CLASSES = (WONDER_OT_bake, WONDER_OT_restore, WONDER_OT_bake_export, WONDER_PT_bake,
           WONDER_OT_decimate, WONDER_OT_apply_decimate, WONDER_OT_purge, WONDER_PT_weight,
           WONDER_PT_lights,
           WONDER_OT_state_define, WONDER_OT_state_frame, WONDER_OT_state_clear, WONDER_OT_state_preview,
           WONDER_OT_preview_stop, WONDER_OT_state_mode, WONDER_PT_states,
           WONDER_OT_sim_bake, WONDER_OT_sim_clear, WONDER_PT_sim)


def remove_handler():
    # Par le nom : une version précédente de l'outil (rechargée) a une autre fonction du même nom.
    # (sync_lights : nom du handler dans les versions précédentes.)
    handlers = bpy.app.handlers.depsgraph_update_post
    for handler in [h for h in handlers if getattr(h, "__name__", "") in {"sync_lights", wonder_sync.__name__}]:
        handlers.remove(handler)


def register():
    # Relancer le script (ou rouvrir scene.blend) ne doit pas doubler l'onglet.
    for cls in CLASSES:
        old = getattr(bpy.types, cls.__name__, None)
        if old is not None:
            bpy.utils.unregister_class(old)
        if getattr(cls, "is_registered", False):  # register() appelé deux fois par le même module
            bpy.utils.unregister_class(cls)
        bpy.utils.register_class(cls)
    remove_handler()
    bpy.app.handlers.depsgraph_update_post.append(wonder_sync)
    # Première synchronisation dès que Blender a fini de charger (bpy.data n'est pas modifiable ici).
    bpy.app.timers.register(wonder_sync, first_interval=0.1)
    bpy.types.Scene.wonder_bake_size = bpy.props.IntProperty(
        name="Taille (px)", default=1024, min=64, max=8192,
        description="Largeur et hauteur des textures cuites",
    )
    bpy.types.Scene.wonder_tri_limit = bpy.props.IntProperty(
        name="Max triangles / objet", default=50000, min=1000, max=1000000,
        description="Au-delà, l'objet est signalé trop lourd (même limite que le contrôle du push)",
    )
    bpy.types.Scene.wonder_sim_state = bpy.props.EnumProperty(
        name="État", default="active",
        items=[(s, s, f"Le tissu joue dans l'action Plant_<couleur>_{s}") for s in STATES],
        description="Dans quel état de la plante la simulation doit jouer",
    )
    bpy.types.Scene.wonder_sim_mode = bpy.props.EnumProperty(
        name="Fin", default="hold", items=LOOP_MODES,
        description="Comment se termine le clip (idle ou active) dans la page",
    )
    bpy.types.Scene.wonder_sim_step = bpy.props.IntProperty(
        name="1 image sur", default=2, min=1, max=10,
        description="Capturer une image sur N : plus N est grand, plus le glb est léger (et le mouvement moins précis)",
    )


def unregister():
    remove_handler()
    for cls in reversed(CLASSES):
        if getattr(bpy.types, cls.__name__, None) is not None:
            bpy.utils.unregister_class(cls)
    del bpy.types.Scene.wonder_bake_size
    del bpy.types.Scene.wonder_tri_limit
    del bpy.types.Scene.wonder_sim_state
    del bpy.types.Scene.wonder_sim_mode
    del bpy.types.Scene.wonder_sim_step


if __name__ == "__main__":
    register()
