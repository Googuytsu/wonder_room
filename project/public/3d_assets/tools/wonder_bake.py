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
par défaut, comme le contrôle du push). « Alléger » ajoute un Decimate réglé pour passer dessous
(le maillage d'origine est gardé), « Annuler » le retire.

Poids des textures : « Réduire » branche une copie réduite (8 bits, JPEG ou PNG, dans textures/)
à la place de la texture, qui reste intacte dans le .blend ; « Revenir à l'original » la rebranche.
Les limites ne font que prévenir : rien n'est jamais supprimé ni modifié automatiquement.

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
    if node.type == "VERTEX_COLOR" and socket.name == "Base Color":
        return True  # couleur de sommets : le glTF l'exporte telle quelle (COLOR_0)
    if node.type == "NORMAL_MAP":
        color = node.inputs["Color"].links
        return not color or color[0].from_node.type == "TEX_IMAGE"
    return False


def displacement_linked(mat):
    """Vrai si la sortie Displacement du matériau est branchée (relief : image ou procédural)."""
    if not mat or not mat.use_nodes:
        return False
    out = next((n for n in mat.node_tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
    return bool(out and out.inputs["Displacement"].is_linked)


def bake_displacement_enabled():
    scene = bpy.context.scene
    return bool(scene and getattr(scene, "wonder_bake_displacement", True))


def inputs_to_bake(mat):
    """Noms des entrées procédurales à cuire (après retour au procédural si déjà cuit).
    Le glTF n'a pas de displacement : s'il y en a un (et que l'option est cochée), on cuit
    aussi la normale, qui le contiendra en relief, même si Normal est déjà une image ou vide."""
    bsdf = principled(mat)
    if not bsdf:
        return []
    if PROP in mat:
        return list(json.loads(mat[PROP])["links"])
    names = [name for name in PASSES if not exportable(bsdf.inputs[name])]
    if "Normal" not in names and bake_displacement_enabled() and displacement_linked(mat):
        names.append("Normal")
    return names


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
    for input_name, original in data["links"].items():
        if not bsdf:
            continue
        target = bsdf.inputs[input_name]
        for link in list(target.links):
            tree.links.remove(link)
        if original is None:  # l'entrée était vide (ex. normale cuite pour le displacement seul)
            continue
        node_name, socket_id = original
        node = tree.nodes.get(node_name)
        if not node:
            continue
        source = next((s for s in node.outputs if s.identifier == socket_id), None)
        if source:
            tree.links.new(source, target)
    for node in [n for n in tree.nodes if n.name.startswith(PREFIX)]:
        tree.nodes.remove(node)
    del mat[PROP]
    return True


# --- Empreinte : ne pas recuire ce qui n'a pas changé ---------------------------------------
# À chaque cuisson, on note une empreinte (hash) de tout ce qui change le résultat : les nodes
# procéduraux et leurs réglages, leurs branchements, la géométrie et les UV de l'objet cuit, la
# taille. Tant qu'elle est la même et que les PNG existent, « Cuire » saute le matériau.

# Réglages de node purement visuels (position, sélection…) : ils ne changent pas la cuisson.
UI_PROPS = {
    "rna_type", "label", "location", "location_absolute", "width", "height", "dimensions",
    "select", "show_options", "show_preview", "show_texture", "hide", "color", "use_custom_color",
    "parent", "internal_links", "inputs", "outputs", "type", "is_active_output", "color_tag",
    "warning_propagation", "description", "width_hidden",
}


def value_repr(value):
    """Une valeur de réglage en texte stable (flottants arrondis, ID par leur nom)."""
    if isinstance(value, bpy.types.ID):
        return value.name_full
    if isinstance(value, float):
        return f"{value:.6g}"
    if isinstance(value, str):
        return value
    if isinstance(value, (set, frozenset)):  # options d'enum : ordre d'un set non garanti
        return "{" + ",".join(sorted(map(str, value))) + "}"
    try:
        return "(" + ",".join(value_repr(v) for v in value) + ")"
    except TypeError:
        return repr(value)


def tree_signature(tree, parts, seen):
    """Ajoute à `parts` tout ce qui compte dans un arbre de nodes (et ses groupes)."""
    if tree is None or tree in seen:
        return
    seen.add(tree)
    for node in sorted(tree.nodes, key=lambda n: n.name):
        if node.name.startswith(PREFIX):
            continue  # nodes ajoutés par l'outil (images cuites)
        parts.append(f"node {node.name} {node.bl_idname}")
        for prop in node.bl_rna.properties:
            pid = prop.identifier
            if pid in UI_PROPS or pid.startswith("bl_") or prop.type == "COLLECTION":
                continue
            value = getattr(node, pid, None)
            if prop.type == "POINTER":
                if isinstance(value, bpy.types.NodeTree):
                    parts.append(f"  {pid}={value.name_full}")
                    tree_signature(value, parts, seen)
                elif isinstance(value, bpy.types.ID):
                    parts.append(f"  {pid}={value.name_full}")
                elif isinstance(value, bpy.types.ColorRamp):
                    parts.append(f"  ramp {value.interpolation} {value.color_mode} "
                                 + ";".join(f"{e.position:.6g}:{value_repr(e.color)}" for e in value.elements))
                elif isinstance(value, bpy.types.CurveMapping):
                    parts.append("  curves " + ";".join(
                        ",".join(f"{p.location[0]:.6g}/{p.location[1]:.6g}" for p in c.points) for c in value.curves))
                continue
            parts.append(f"  {pid}={value_repr(value)}")
        for socket in node.inputs:
            if not socket.is_linked and hasattr(socket, "default_value"):
                parts.append(f"  in {socket.identifier}={value_repr(socket.default_value)}")
    for link in sorted(tree.links, key=lambda l: (l.from_node.name, l.to_node.name, l.to_socket.identifier)):
        if not (link.from_node.name.startswith(PREFIX) or link.to_node.name.startswith(PREFIX)):
            parts.append(f"link {link.from_node.name}.{link.from_socket.identifier} > "
                         f"{link.to_node.name}.{link.to_socket.identifier}")


def bake_signature(context, mat, objs, size):
    """Empreinte de ce que la cuisson de `mat` sur `objs` (un objet ou une liste) donnerait. Même
    valeur avant cuisson (procédural branché) et après (images branchées, procédural noté dans
    mat[PROP])."""
    import hashlib
    import numpy as np

    objs = objs if isinstance(objs, (list, tuple)) else [objs]
    parts = [f"size {size}", "objects " + ",".join(sorted(o.name_full for o in objs)),
             f"displacement {bake_displacement_enabled()} {mat.displacement_method}"]
    tree_signature(mat.node_tree, parts, set())
    if PROP in mat:  # cuit : les branchements procéduraux sont notés, pas dans l'arbre
        data = json.loads(mat[PROP])
        bsdf = mat.node_tree.nodes.get(data["bsdf"])
        for input_name, original in data["links"].items():
            if original is None:
                continue  # entrée vide avant la cuisson : pas de lien procédural
            node_name, socket_id = original
            target = bsdf.inputs[input_name].identifier if bsdf else input_name
            parts.append(f"link {node_name}.{socket_id} > {data['bsdf']}.{target}")
    digest = hashlib.sha1("\n".join(sorted(parts)).encode("utf-8"))
    # Géométrie et UV telles que cuites (modifiers compris), pour chaque objet.
    depsgraph = context.evaluated_depsgraph_get()
    for obj in sorted(objs, key=lambda o: o.name_full):
        mesh = obj.evaluated_get(depsgraph).data
        co = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
        mesh.vertices.foreach_get("co", co)
        digest.update(co.round(5).tobytes())
        uv_layer = mesh.uv_layers.active
        if uv_layer:
            uv = np.empty(len(uv_layer.data) * 2, dtype=np.float32)
            uv_layer.data.foreach_get("uv", uv)
            digest.update(uv.round(5).tobytes())
        digest.update(f"{len(mesh.polygons)} {len(mesh.loops)}".encode())
    return digest.hexdigest()


def baked_files_exist(mat):
    """Vrai si toutes les images cuites du matériau existent sur le disque."""
    nodes = [n for n in mat.node_tree.nodes if n.name.startswith(PREFIX) and n.type == "TEX_IMAGE"]
    return bool(nodes) and all(n.image and os.path.isfile(bpy.path.abspath(n.image.filepath)) for n in nodes)


def is_up_to_date(context, mat, objs, size):
    """Déjà cuit, rien n'a changé depuis, et les PNG sont là : inutile de recuire."""
    if PROP not in mat:
        return False
    saved = json.loads(mat[PROP]).get("signature")
    return saved is not None and baked_files_exist(mat) and saved == bake_signature(context, mat, objs, size)


# --- Préparation pour le glTF : sortie web des shaders maison, matériaux partagés ----------------

WEB_OUTPUT = "Sortie web"       # sortie Material Output (cible All) lue par le glTF et la cuisson
WEB_BSDF = "Principled (web)"   # son Principled BSDF
# Entrées couleur d'un shader maison qui donnent sa teinte visible (dans cet ordre de préférence).
COLOR_HINTS = ("sss", "subsurface", "translucent", "base", "albedo", "emission", "color")
COLOR_IGNORED = ("specular", "sheen", "coat", "attenuation", "atenuation", "absorption", "absortion")


def active_output(mat):
    return next((n for n in mat.node_tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)


def surface_nodes(mat):
    """Les nodes qui mènent à la surface de la sortie active (groupes compris)."""
    out = active_output(mat)
    found, stack = [], [out.inputs["Surface"]] if out else []
    seen = set()
    while stack:
        socket = stack.pop()
        for link in socket.links:
            node = link.from_node
            if node in seen:
                continue
            seen.add(node)
            found.append(node)
            stack.extend(node.inputs)
            if node.type == "GROUP" and node.node_tree:
                for inner in node.node_tree.nodes:
                    if inner not in seen:
                        seen.add(inner)
                        found.append(inner)
    return found


GLASS_TYPES = {"BSDF_GLASS", "BSDF_REFRACTION", "BSDF_TRANSPARENT"}


def needs_web_output(mat):
    """Un shader que le glTF ne sait pas lire : aucun Principled BSDF ne mène à la sortie active
    (le glTF en trouve un même derrière un Mix Shader : celui-là s'exporte déjà)."""
    if not mat or not mat.use_nodes:
        return False
    out = active_output(mat)
    if not (out and out.inputs["Surface"].is_linked):
        return False
    return not any(n.type == "BSDF_PRINCIPLED" for n in surface_nodes(mat))


def shader_color(mat):
    """Teinte d'un shader maison : moyenne de ses couleurs « visibles » (SSS, translucide, base…)."""
    found = []
    for node in mat.node_tree.nodes:
        for socket in node.inputs:
            if socket.type != "RGBA" or socket.is_linked:
                continue
            name = socket.name.lower()
            if any(word in name for word in COLOR_IGNORED):
                continue
            rank = next((i for i, hint in enumerate(COLOR_HINTS) if hint in name), None)
            if rank is not None:
                found.append((rank, tuple(socket.default_value[:3])))
    if not found:
        return (0.8, 0.8, 0.8)
    best = min(rank for rank, _ in found)
    picked = [c for rank, c in found if rank <= best + 2]  # les teintes principales, pas la diffuse beige
    return tuple(sum(c[i] for c in picked) / len(picked) for i in range(3))


def add_web_output(mat):
    """Ajoute une sortie « Sortie web » (Principled, cible All, active) à un shader maison. Le
    shader d'origine reste branché pour EEVEE (sa sortie passe en cible EEVEE, prioritaire)."""
    tree = mat.node_tree
    original = active_output(mat)
    existing = tree.nodes.get(WEB_OUTPUT)
    if existing and existing != original:  # déjà là mais plus active : on la réactive
        existing.is_active_output = True
        return shader_color(mat)
    color = shader_color(mat)
    glass = next((n for n in surface_nodes(mat) if n.type in GLASS_TYPES), None)
    bsdf = tree.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.name = bsdf.label = WEB_BSDF
    bsdf.location = original.location.x, original.location.y - 420
    if glass:  # verre : transparent dans la page (transmission glTF), pas une couleur opaque
        tint = glass.inputs["Color"].default_value[:3] if "Color" in glass.inputs else (1, 1, 1)
        color = tuple(tint)
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Transmission Weight"].default_value = 1.0
        bsdf.inputs["Roughness"].default_value = glass.inputs["Roughness"].default_value if "Roughness" in glass.inputs else 0.0
        if "IOR" in glass.inputs:
            bsdf.inputs["IOR"].default_value = glass.inputs["IOR"].default_value
    else:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.35
        bsdf.inputs["Emission Color"].default_value = (*color, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 0.25  # la lueur d'un shader translucide
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    out.name = out.label = WEB_OUTPUT
    out.target = "ALL"
    out.location = original.location.x + 280, original.location.y - 420
    tree.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    if original.target == "ALL":
        original.target = "EEVEE"
    out.is_active_output = True  # une seule sortie active : celle que lisent le glTF et la cuisson
    return color


def prepare_materials(context):
    """Rend les matériaux locaux de la scène exportables (avant la cuisson). Renvoie un rapport."""
    report = []
    users = scene_materials(context.scene)
    for mat in users:
        if is_local(mat) and needs_web_output(mat):
            color = add_web_output(mat)
            report.append(f"{mat.name} : shader maison → « {WEB_OUTPUT} » (Principled, "
                          f"couleur {', '.join(f'{c:.2f}' for c in color)}) ; EEVEE garde l'original")
    # Un matériau procédural partagé par plusieurs maillages : une seule texture pour tous.
    # Sans UV : UV créées ensemble (une seule carte partagée, sans chevauchement). Avec des UV qui
    # se chevaucheraient d'un objet à l'autre : une copie du matériau par maillage.
    for mat, objects in scene_materials(context.scene).items():
        if not is_local(mat) or PROP in mat or not inputs_to_bake(mat):
            continue
        visible = [o for o in objects if o.visible_get() and is_local(o.data)]
        meshes = {o.data for o in visible}
        if len(meshes) < 2:
            continue
        if all(not m.uv_layers for m in meshes):
            continue  # bake_scene crée des UV communes à tous (ensure_uv_together)
        first = visible[0].data
        for obj in visible:
            if obj.data is first:
                continue
            copy = mat.copy()
            copy.name = f"{mat.name} ({obj.name})"
            for slot in obj.material_slots:
                if slot.material == mat:
                    slot.material = copy
        report.append(f"{mat.name} : une copie par objet ({len(meshes)} maillages avec leurs propres UV)")
    return report


# --- Cuisson -----------------------------------------------------------------------------

def ensure_uv(context, obj):
    """Ajoute des UV (Smart UV Project) aux objets qui n'en ont pas."""
    return ensure_uv_together(context, [obj])


def ensure_uv_together(context, objs):
    """Ajoute des UV aux objets qui n'en ont pas, tous ensemble : leurs îles sont rangées sur une
    seule carte sans chevauchement (une texture commune pour un matériau partagé)."""
    todo, seen = [], set()
    for obj in objs:
        if not obj.data.uv_layers and obj.data not in seen:
            todo.append(obj)
            seen.add(obj.data)
    if not todo:
        return []
    # Seuls ces objets passent en édition : les autres objets sélectionnés y entreraient aussi
    # (édition multi-objets) et Smart UV Project écraserait LEURS UV.
    for o in context.view_layer.objects:
        o.select_set(False)
    for obj in todo:
        obj.select_set(True)
    context.view_layer.objects.active = todo[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(island_margin=0.02)
    bpy.ops.object.mode_set(mode="OBJECT")
    return [o.name for o in todo]


def bake_material(context, mat, objs, size, report):
    objs = objs if isinstance(objs, (list, tuple)) else [objs]
    obj = objs[0]
    tree = mat.node_tree
    bsdf = principled(mat)
    restore(mat)  # si déjà cuit : on repart du procédural
    to_bake = inputs_to_bake(mat)  # puis on décide (l'option displacement a pu changer)

    blend = os.path.splitext(os.path.basename(bpy.data.filepath))[0] or "sans_nom"
    folder = bpy.path.abspath(TEXTURE_DIR)
    os.makedirs(folder, exist_ok=True)

    # Cycles cuit dans le node Image Texture « actif » de CHAQUE matériau des objets :
    # leurs autres matériaux reçoivent une petite image temporaire.
    dummy = bpy.data.images.new(PREFIX + "temp", 8, 8)
    temp_nodes = []
    others = {slot.material for o in objs for slot in o.material_slots}
    for other in others:
        if other and other != mat and other.use_nodes:
            node = other.node_tree.nodes.new("ShaderNodeTexImage")
            node.image = dummy
            other.node_tree.nodes.active = node
            temp_nodes.append((other, node))

    # Seuls ces objets sont sélectionnés pendant la cuisson : ils cuisent tous dans la même image
    # (leurs UV ne se chevauchent pas, voir ensure_uv_together).
    for o in context.view_layer.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    context.view_layer.objects.active = obj

    # Le displacement « vrai » (Displacement only / and Bump) déplacerait la géométrie pendant la
    # cuisson : on le passe en relief (Bump) le temps de cuire, pour qu'il finisse dans la normale.
    saved_displacement = mat.displacement_method
    if displacement_linked(mat) and bake_displacement_enabled():
        mat.displacement_method = "BUMP"

    baked = {}
    try:
        for i, input_name in enumerate(to_bake):
            spec = PASSES[input_name]
            name = f"{blend}_{mat.name}_{spec['suffix']}"
            image = bpy.data.images.get(name) or bpy.data.images.new(name, size, size, alpha=False)
            if image.source == "FILE" and not os.path.isfile(bpy.path.abspath(image.filepath)):
                # PNG supprimé ou déplacé : repartir d'une image vierge (sinon pas de pixels à cuire)
                image.source = "GENERATED"
                image.generated_width = image.generated_height = size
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
        mat.displacement_method = saved_displacement
        for other, node in temp_nodes:
            other.node_tree.nodes.remove(node)
        bpy.data.images.remove(dummy)

    # Mémoriser les branchements procéduraux, puis brancher les images à leur place.
    links = {}
    for input_name, node in baked.items():
        target = bsdf.inputs[input_name]
        old = target.links[0] if target.links else None  # vide : normale cuite pour le displacement
        links[input_name] = [old.from_node.name, old.from_socket.identifier] if old else None
        if old:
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
    # Empreinte de cette cuisson : la prochaine fois, on ne recuit que si elle a changé.
    data = json.loads(mat[PROP])
    data["signature"] = bake_signature(context, mat, objs, size)
    mat[PROP] = json.dumps(data)
    shared = f" ({len(objs)} objets, une texture commune)" if len(objs) > 1 else ""
    report.append(f"{mat.name} : {', '.join(baked)} → textures/{blend}_{mat.name}_*.png{shared}")


def bake_scene(context, size, force=False):
    """Cuit les matériaux procéduraux locaux de la scène, sauf ceux déjà cuits et inchangés
    (sauf si force). Renvoie (cuits, ignorés, inchangés)."""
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

    done, skipped, unchanged = [], [], []
    try:
        done.extend(prepare_materials(context))
        for mat, objects in scene_materials(scene).items():
            if not inputs_to_bake(mat):
                continue
            if not is_local(mat):
                if PROP in mat:
                    continue  # déjà cuit dans le fichier de la plante
                source = mat.library.filepath if mat.library else "un autre fichier"
                skipped.append(f"{mat.name} : lié depuis {bpy.path.basename(source)} (Cuire + Export All le cuit dans ce fichier)")
                continue
            visible = [o for o in objects if o.visible_get() and is_local(o.data)]
            if not visible:
                skipped.append(f"{mat.name} : aucun objet visible et modifiable ne l'utilise")
                continue
            # Un objet par maillage (les instances d'un même maillage partagent ses UV).
            bakers, seen = [], set()
            for o in visible:
                if o.data not in seen:
                    bakers.append(o)
                    seen.add(o.data)
            if not force and is_up_to_date(context, mat, bakers, size):
                unchanged.append(mat.name)
                continue
            created = ensure_uv_together(context, bakers)
            if created:
                done.append(f"{', '.join(created)} : UV créées automatiquement (Smart UV Project"
                            + (", une carte commune)" if len(created) > 1 else ")"))
            bake_material(context, mat, bakers, size, done)
    finally:
        scene.render.engine = saved["engine"]
        scene.cycles.samples = saved["samples"]
        for o in context.view_layer.objects:
            o.select_set(o in saved["selected"])
        context.view_layer.objects.active = saved["active"]
    return done, skipped, unchanged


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
    """Analyse du poids (rien n'est modifié). Renvoie un dict :
      total    : triangles exportés au total ;
      heavy    : [(objet, triangles exportés)] au-dessus de la limite, du plus lourd au plus léger ;
      lightened: [(objet, triangles d'origine, triangles exportés)] allégés par « Alléger »
                 (modifier Decimate : le maillage d'origine est gardé, « Annuler » le retire) ;
      orphans  : [(maillage, triangles)] lourds et utilisés par aucun objet (gardés dans le .blend).
    """
    depsgraph = context.evaluated_depsgraph_get()
    total, heavy, lightened = 0, [], []
    for obj in export_meshes(context.scene):
        count = triangle_count(obj.evaluated_get(depsgraph).data)
        total += count
        if count > limit:
            heavy.append((obj, count))
        if obj.modifiers.get(DECIMATE):
            lightened.append((obj, triangle_count(obj.data), count))
    orphans = [(m, triangle_count(m)) for m in bpy.data.meshes
               if m.users == 0 and is_local(m) and triangle_count(m) > limit]
    heavy.sort(key=lambda row: -row[1])
    return {"total": total, "heavy": heavy, "lightened": lightened, "orphans": orphans}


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


# --- Poids des textures et des fichiers --------------------------------------------------------
# Les textures pèsent souvent le plus : une 4096 px en PNG 16 bits fait ~70 Mio dans le glb ; en
# 2048 px JPEG, ~1 Mio. Les limites ci-dessous ne font que PRÉVENIR (comme SIZE_LIMITS dans
# src/sceneContract.js). Alléger est un choix, et réversible : « Réduire » branche une COPIE
# réduite à la place de l'image, qui reste intacte dans le .blend ; « Revenir à l'original »
# la rebranche. Rien n'est supprimé ni modifié.

MIB = 1024 * 1024
FILE_WARN_MIB = 50
TEXTURE_MAX_MIB = 4
ORIGINAL = "wonder_original"            # sur une copie réduite : nom de l'image d'origine
ORIGINAL_FAKE = "wonder_original_fake"  # … et si l'origine avait déjà un « fake user »
DATA_COLORSPACES = {"Non-Color", "Raw", "Generic Data"}  # normales, rugosité… : pas de conversion


def image_bytes(image):
    """Poids de l'image : données empaquetées dans le .blend, sinon fichier sur le disque."""
    if image.packed_file:
        return image.packed_file.size
    path = bpy.path.abspath(image.filepath) if image.filepath else ""
    return os.path.getsize(path) if path and os.path.isfile(path) else 0


def node_trees(tree, seen=None):
    """Un arbre de nodes et ceux des groupes qu'il contient."""
    seen = seen if seen is not None else set()
    if tree is None or tree in seen:
        return
    seen.add(tree)
    yield tree
    for node in tree.nodes:
        if node.type == "GROUP":
            yield from node_trees(node.node_tree, seen)


def export_images(scene):
    """{image: {matériaux}} des textures utilisées par les objets exportés."""
    images = {}
    for obj in export_meshes(scene):
        for slot in obj.material_slots:
            mat = slot.material
            if not (mat and mat.use_nodes):
                continue
            for tree in node_trees(mat.node_tree):
                for node in tree.nodes:
                    if node.type == "TEX_IMAGE" and node.image:
                        images.setdefault(node.image, set()).add(mat.name)
    return images


def texture_problems(image, max_px):
    problems = []
    if max(image.size) > max_px:
        problems.append(f"{image.size[0]}×{image.size[1]} px")
    if image_bytes(image) > TEXTURE_MAX_MIB * MIB:
        problems.append(f"{image_bytes(image) / MIB:.1f} Mio")
    if image.is_float:
        problems.append("16/32 bits")  # exportée en PNG 16 bits : deux fois plus lourde, sans gain visible
    return problems


def alpha_used(image):
    """Vrai si la sortie Alpha d'un node de cette image est branchée quelque part."""
    for mat in bpy.data.materials:
        if mat.use_nodes:
            for tree in node_trees(mat.node_tree):
                for node in tree.nodes:
                    if node.type == "TEX_IMAGE" and node.image == image and node.outputs["Alpha"].links:
                        return True
    return False


def replace_image_in_materials(old, new):
    """Fait pointer vers `new` tous les nodes Image Texture des matériaux locaux qui utilisent `old`."""
    count = 0
    for mat in bpy.data.materials:
        if mat.library or not mat.use_nodes:
            continue
        for tree in node_trees(mat.node_tree):
            for node in tree.nodes:
                if node.type == "TEX_IMAGE" and node.image == old:
                    node.image = new
                    count += 1
    return count


def reduce_image(image, max_px, fmt):
    """Crée une COPIE réduite de l'image (max_px de côté, 8 bits, JPEG ou PNG) dans
    3d_assets/textures/ et la branche à la place de l'image dans les matériaux.
    L'image d'origine n'est ni modifiée ni supprimée : elle reste dans le .blend (fake user)
    et « Revenir à l'original » la rebranche. Renvoie la copie."""
    import numpy as np

    if alpha_used(image):
        fmt = "PNG"  # le JPEG n'a pas de transparence
    w, h = image.size
    k = min(1.0, max_px / max(w, h))
    nw, nh = max(1, round(w * k)), max(1, round(h * k))
    work = image.copy()  # on réduit un double temporaire, jamais l'original
    try:
        if (nw, nh) != (w, h):
            work.scale(nw, nh)
        pixels = np.empty(nw * nh * 4, dtype=np.float32)
        work.pixels.foreach_get(pixels)
    finally:
        bpy.data.images.remove(work)
    colorspace = image.colorspace_settings.name
    if image.is_float and colorspace not in DATA_COLORSPACES:
        # Couleur en virgule flottante = linéaire : l'encoder en sRGB pour 8 bits sans bandes.
        rgb = pixels.reshape(-1, 4)[:, :3]
        rgb[:] = np.where(rgb <= 0.0031308, 12.92 * rgb, 1.055 * np.power(np.clip(rgb, 0, None), 1 / 2.4) - 0.055)
        colorspace = "sRGB"

    folder = bpy.path.abspath(TEXTURE_DIR)
    os.makedirs(folder, exist_ok=True)
    base = bpy.path.clean_name(os.path.splitext(image.name)[0])
    ext = "jpg" if fmt == "JPEG" else "png"
    path = os.path.join(folder, f"{base}_{max(nw, nh)}.{ext}")

    out = bpy.data.images.new(PREFIX + "reduce", nw, nh, alpha=(fmt == "PNG"), float_buffer=False)
    try:
        out.colorspace_settings.name = colorspace  # 8 bits : les valeurs sont écrites telles quelles
        out.pixels.foreach_set(np.clip(pixels, 0, 1))
        out.filepath_raw = path
        out.file_format = fmt
        out.save(quality=90)
    finally:
        bpy.data.images.remove(out)

    reduced = bpy.data.images.load(path, check_existing=False)
    reduced.name = f"{os.path.splitext(image.name)[0]}_{max(nw, nh)}"
    reduced.colorspace_settings.name = colorspace
    reduced[ORIGINAL] = image.name
    reduced[ORIGINAL_FAKE] = image.use_fake_user
    image.use_fake_user = True  # l'original reste dans le .blend même quand plus rien ne l'utilise
    replace_image_in_materials(image, reduced)
    return reduced


def restore_image(reduced):
    """Rebranche l'image d'origine à la place de sa copie réduite, et retire la copie du .blend
    (le fichier réduit reste dans textures/, sans être utilisé). Renvoie l'original, ou None."""
    original = bpy.data.images.get(reduced.get(ORIGINAL, ""))
    if original is None:
        return None
    replace_image_in_materials(reduced, original)
    original.use_fake_user = bool(reduced.get(ORIGINAL_FAKE, False))
    bpy.data.images.remove(reduced)
    return original


def file_weights(scene):
    """[(libellé, octets)] : le .blend ouvert et le dernier glb exporté (si on le trouve).
    À titre d'information : aucune limite n'est imposée."""
    rows = []
    if bpy.data.filepath and os.path.isfile(bpy.data.filepath):
        rows.append((bpy.path.basename(bpy.data.filepath), os.path.getsize(bpy.data.filepath)))
    col = bpy.data.collections.get("EXPORT")
    for exporter in (col.exporters if col else []):
        path = bpy.path.abspath(exporter.export_properties.filepath)
        if os.path.isfile(path):
            rows.append((os.path.basename(path), os.path.getsize(path)))
    return rows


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
    if bpy.context.scene:
        sync_environment(bpy.context.scene)
    return None  # pour bpy.app.timers : ne pas relancer


# --- Fond et environnement de la page -------------------------------------------------------
# Le glTF n'exporte ni le World ni le fond. Les réglages du panneau « Fond et environnement »
# sont recopiés automatiquement en propriété wonder_environment de la collection EXPORT :
# l'export les met dans les extras de la scène glTF, et src/environment.js les applique.
# Les fichiers (HDRI, image de fond) sont copiés dans 3d_assets/environment/, que la page sert.
# Rien n'est modifié dans le World existant : la prévisualisation utilise un World à part.

ENV_PROP = "wonder_environment"
ENV_DIR = "//environment"
WORLD_NAME = "WONDER_World"                  # World de prévisualisation créé par l'outil
PREVIOUS_WORLD = "wonder_previous_world"     # sur la scène : le World à remettre
HDRI_GLOB = "*.hdr;*.exr;*.jpg;*.jpeg;*.png;*.webp"
IMAGE_GLOB = "*.jpg;*.jpeg;*.png;*.webp;*.gif;*.svg"


def public_url(path):
    """Adresse de `path` pour la page (relative au dossier public/), ou None s'il n'y est pas."""
    if not path:
        return None
    parts = os.path.normpath(bpy.path.abspath(path)).replace("\\", "/").split("/")
    if "public" not in parts:
        return None
    start = len(parts) - parts[::-1].index("public")
    return "/".join(parts[start:])


def copy_into_environment(source):
    """Copie `source` dans 3d_assets/environment/ (sauf s'il est déjà servi par la page) et
    renvoie son chemin relatif au .blend. L'original n'est ni déplacé ni modifié."""
    import shutil

    source = os.path.normpath(bpy.path.abspath(source))
    if public_url(source):
        return bpy.path.relpath(source)
    folder = bpy.path.abspath(ENV_DIR)
    os.makedirs(folder, exist_ok=True)
    target = os.path.join(folder, os.path.basename(source))
    if not (os.path.isfile(target) and os.path.getsize(target) == os.path.getsize(source)):
        shutil.copy2(source, target)
    return bpy.path.relpath(target)


def environment_settings(scene):
    """Les réglages tels que la page les lit (voir src/environment.js)."""
    environment = {"mode": scene.wonder_env_mode}
    if scene.wonder_env_mode == "hdri":
        environment["url"] = public_url(scene.wonder_env_file)
        environment["strength"] = round(scene.wonder_env_strength, 4)
        environment["rotation"] = round(scene.wonder_env_rotation, 5)  # radians, autour de la verticale
    background = {"mode": scene.wonder_bg_mode}
    if scene.wonder_bg_mode in {"color", "image", "transparent"}:
        background["color"] = [round(c, 5) for c in scene.wonder_bg_color]  # sRGB (comme en CSS)
    if scene.wonder_bg_mode == "hdri":
        background["url"] = public_url(scene.wonder_env_file)
        background["blur"] = round(scene.wonder_bg_blur, 4)
        background["strength"] = round(scene.wonder_bg_strength, 4)
        background["rotation"] = round(scene.wonder_env_rotation, 5)
    if scene.wonder_bg_mode == "image":
        background["url"] = public_url(scene.wonder_bg_image)
    return {"environment": environment, "background": background}


def sync_environment(scene):
    """Recopie les réglages sur la collection EXPORT (seulement dans le fichier qui l'a)."""
    col = bpy.data.collections.get("EXPORT")
    if col is None or col.library is not None:
        return False
    return write_props(col, {ENV_PROP: environment_settings(scene)}, (ENV_PROP,))


def ensure_environment_files(scene):
    """Les fichiers d'environnement utilisés (HDRI, image de fond) doivent exister dans
    environment/ pour que la page les charge. Un HDRI pris dans BlenderKit ou Poliigon sur une
    autre machine n'existe souvent que *empaqueté* dans le .blend : on l'écrit alors à sa place.
    Renvoie (écrits, manquants)."""
    written, missing = [], []
    used = []
    if scene.wonder_env_mode == "hdri" or scene.wonder_bg_mode == "hdri":
        used.append(scene.wonder_env_file)
    if scene.wonder_bg_mode == "image":
        used.append(scene.wonder_bg_image)
    for path in filter(None, used):
        target = bpy.path.abspath(path)
        if os.path.isfile(target):
            continue
        name = os.path.basename(target.replace("\\", "/"))
        image = next((im for im in bpy.data.images
                      if im.packed_file and os.path.basename(im.filepath.replace("\\", "/")) == name), None)
        if image is None:
            missing.append(name)
            continue
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, "wb") as f:
            f.write(image.packed_file.data)
        written.append(name)
    return written, missing


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def build_preview_world(scene):
    """(Re)construit le World WONDER_World d'après les réglages, pour voir dans Blender
    (mode Rendu ou Material Preview avec « World ») ce que la page affichera."""
    world = bpy.data.worlds.get(WORLD_NAME) or bpy.data.worlds.new(WORLD_NAME)
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    out.location = (600, 0)

    env_image = None
    if scene.wonder_env_file and os.path.isfile(bpy.path.abspath(scene.wonder_env_file)):
        env_image = bpy.data.images.load(bpy.path.abspath(scene.wonder_env_file), check_existing=True)

    def hdri_background(strength, y):
        """Background branché sur l'HDRI tourné comme dans la page."""
        coords = nt.nodes.new("ShaderNodeTexCoord")
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.vector_type = "POINT"
        mapping.inputs["Rotation"].default_value[2] = -scene.wonder_env_rotation  # tourne l'HDRI de +rotation
        tex = nt.nodes.new("ShaderNodeTexEnvironment")
        tex.image = env_image
        node = nt.nodes.new("ShaderNodeBackground")
        node.inputs["Strength"].default_value = strength
        for i, n in enumerate((coords, mapping, tex, node)):
            n.location = (-600 + 250 * i, y)
        nt.links.new(coords.outputs["Generated"], mapping.inputs["Vector"])
        nt.links.new(mapping.outputs["Vector"], tex.inputs["Vector"])
        nt.links.new(tex.outputs["Color"], node.inputs["Color"])
        return node

    # Ce qui éclaire (rayons non caméra) : l'HDRI, ou rien (seules les lumières de la scène).
    if scene.wonder_env_mode == "hdri" and env_image:
        lighting = hdri_background(scene.wonder_env_strength, 200)
    else:
        lighting = nt.nodes.new("ShaderNodeBackground")
        lighting.inputs["Strength"].default_value = 0.0
        lighting.location = (150, 200)
    # Ce que la caméra voit derrière la scène : le fond de la page.
    if scene.wonder_bg_mode == "hdri" and env_image:
        backdrop = hdri_background(scene.wonder_bg_strength, -200)
    else:
        backdrop = nt.nodes.new("ShaderNodeBackground")
        backdrop.inputs["Color"].default_value = (*[srgb_to_linear(c) for c in scene.wonder_bg_color], 1.0)
        backdrop.location = (150, -200)
    path = nt.nodes.new("ShaderNodeLightPath")
    path.location = (150, 450)
    mix = nt.nodes.new("ShaderNodeMixShader")
    mix.location = (400, 0)
    nt.links.new(path.outputs["Is Camera Ray"], mix.inputs["Fac"])
    nt.links.new(lighting.outputs["Background"], mix.inputs[1])
    nt.links.new(backdrop.outputs["Background"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])

    if scene.world != world:
        scene[PREVIOUS_WORLD] = scene.world.name if scene.world else ""
        scene.world = world
    return world


def restore_previous_world(scene):
    """Remet le World d'avant la prévisualisation (WONDER_World reste dans le fichier)."""
    name = scene.get(PREVIOUS_WORLD)
    if name is None:
        return False
    scene.world = bpy.data.worlds.get(name) if name else None
    del scene[PREVIOUS_WORLD]
    return True


def read_world(scene):
    """Reprend l'HDRI, la force et la rotation du World actuel (s'il a une Environment Texture).
    Renvoie un message, ou None si rien à reprendre."""
    world = scene.world
    if not (world and world.use_nodes):
        return None
    tex = next((n for n in world.node_tree.nodes if n.type == "TEX_ENVIRONMENT" and n.image), None)
    if tex is None:
        return None
    image = tex.image
    if image.packed_file:  # HDRI empaqueté dans le .blend : on en écrit une copie
        folder = bpy.path.abspath(ENV_DIR)
        os.makedirs(folder, exist_ok=True)
        target = os.path.join(folder, bpy.path.basename(image.filepath) or image.name)
        with open(target, "wb") as f:
            f.write(image.packed_file.data)
        scene.wonder_env_file = bpy.path.relpath(target)
    elif os.path.isfile(bpy.path.abspath(image.filepath)):
        scene.wonder_env_file = copy_into_environment(image.filepath)
    else:
        return f"Fichier de l'HDRI introuvable : {image.filepath}"
    background = next((n for n in world.node_tree.nodes if n.type == "BACKGROUND"), None)
    if background:
        scene.wonder_env_strength = background.inputs["Strength"].default_value
    mapping = next((n for n in world.node_tree.nodes if n.type == "MAPPING"), None)
    if mapping:
        scene.wonder_env_rotation = -mapping.inputs["Rotation"].default_value[2]
    scene.wonder_env_mode = "hdri"
    return f"Repris du World « {world.name} » : {bpy.path.basename(scene.wonder_env_file)}"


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
    bl_description = ("Cuit Base Color, Roughness et Normal procédurales en PNG et les branche pour l'export glTF. "
                      "Les matériaux déjà cuits et inchangés depuis sont sautés")
    bl_options = {"REGISTER", "UNDO"}

    # Vrai : recuit tout, même ce qui n'a pas changé (bouton « Tout recuire »).
    force: bpy.props.BoolProperty(default=False, options={"SKIP_SAVE"})

    def execute(self, context):
        if not bpy.data.filepath:
            self.report({"ERROR"}, "Enregistre d'abord le .blend : les textures sont rangées à côté de lui.")
            return {"CANCELLED"}
        done, skipped, unchanged = bake_scene(context, context.scene.wonder_bake_size, force=self.force)
        if unchanged:
            self.report({"INFO"}, f"Déjà cuits et inchangés, pas recuits : {', '.join(unchanged)}")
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


# Chemin d'export du projet : public/models/scene.glb (ce que la page charge, MODEL_URL), écrit
# RELATIF à scene.blend pour marcher sur toutes les machines. Un chemin absolu (choisi dans le
# navigateur de fichiers sans « Relative Path ») pointe vers l'ordinateur de quelqu'un d'autre.
EXPORT_PATH = "//../models/scene.glb"


def export_path_ok(path):
    """Vrai si `path` est relatif au .blend et tombe sur public/models/scene.glb à côté de lui."""
    same = lambda p: os.path.normcase(os.path.normpath(bpy.path.abspath(p)))
    return path.startswith("//") and same(path) == same(EXPORT_PATH)


def wrong_export_paths(col):
    """Chemins des exporteurs de la collection qui n'écrivent pas public/models/scene.glb."""
    return [e.export_properties.filepath for e in col.exporters if not export_path_ok(e.export_properties.filepath)]


def fix_export_paths(col):
    """Remet le chemin du projet sur les exporteurs fautifs. Renvoie les anciens chemins."""
    old = []
    for exporter in col.exporters:
        if not export_path_ok(exporter.export_properties.filepath):
            old.append(exporter.export_properties.filepath)
            exporter.export_properties.filepath = EXPORT_PATH
    return old


# Export rapide. Pour chaque image de chaque action, l'exporteur recalcule toute la scène (tous les
# os des squelettes, les maillages déformés) : des dizaines de minutes avec les squelettes des
# plantes. On n'échantillonne qu'une image sur 2 (three.js interpole entre elles) et on met de côté
# les autres objets pendant l'échantillonnage.
EXPORT_FRAME_STEP = 2


def apply_fast_export(props):
    """Règle l'exporteur pour un export rapide. Renvoie la liste des réglages changés."""
    changed = []
    if getattr(props, "export_frame_step", EXPORT_FRAME_STEP) != EXPORT_FRAME_STEP:
        props.export_frame_step = EXPORT_FRAME_STEP
        changed.append(f"Sampling Rate : 1 image sur {EXPORT_FRAME_STEP}")
    if hasattr(props, "export_optimize_disable_viewport") and not props.export_optimize_disable_viewport:
        props.export_optimize_disable_viewport = True
        changed.append("« Disable viewport for other objects » activé")
    return changed


class WONDER_OT_fix_export_path(bpy.types.Operator):
    bl_idname = "wonder.fix_export_path"
    bl_label = "Remettre le chemin du projet"
    bl_description = ("Fait écrire Export All dans public/models/scene.glb (chemin relatif à scene.blend, "
                      "valable sur toutes les machines). Annulable avec Ctrl+Z")
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        col = bpy.data.collections.get("EXPORT")
        old = fix_export_paths(col) if col else []
        for path in old:
            self.report({"INFO"}, f"Chemin d'export : {path} → {EXPORT_PATH}")
        if old:
            self.report({"INFO"}, "Enregistre scene.blend pour garder ce chemin.")
        return {"FINISHED"}


# --- Plantes liées : préparées et cuites dans leur propre fichier, depuis scene.blend ------------
# Un matériau lié est en lecture seule dans scene.blend. « Cuire + Export All » ouvre donc en
# arrière-plan (un second Blender, sans fenêtre) chaque plant_<couleur>.blend dont un matériau
# n'est pas exportable tel quel, y lance la même préparation et la même cuisson, l'enregistre,
# puis recharge la plante dans la scène. Le fichier de la plante change : à committer.

LINKED_FLAG = "--wonder-bake-file"


def linked_needing_bake(scene):
    """{bibliothèque: [matériaux]} : matériaux liés, utilisés dans la scène, pas exportables."""
    todo = {}
    for mat in scene_materials(scene):
        if not mat.library:
            continue
        if needs_web_output(mat) or (PROP not in mat and inputs_to_bake(mat)):
            todo.setdefault(mat.library, []).append(mat.name)
    return todo


def bake_linked_plants(context):
    """Cuit les plantes liées qui en ont besoin. Renvoie (rapport, erreurs)."""
    import subprocess

    report, errors = [], []
    # Ce fichier : à côté de scene.blend (chargé depuis un bloc texte, __file__ n'est pas un chemin).
    tool = bpy.path.abspath("//tools/wonder_bake.py")
    if not os.path.isfile(tool):
        tool = os.path.abspath(__file__)
    for library, names in linked_needing_bake(context.scene).items():
        path = bpy.path.abspath(library.filepath)
        label = bpy.path.basename(path)
        if not os.path.isfile(path):
            errors.append(f"{label} introuvable : {', '.join(names)} pas exportables")
            continue
        command = [bpy.app.binary_path, "-b", "--factory-startup", path, "--python", tool, "--", LINKED_FLAG]
        try:
            run = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=1800)
        except subprocess.TimeoutExpired:
            errors.append(f"{label} : cuisson trop longue, abandonnée")
            continue
        lines = [l[len("WONDER: "):] for l in run.stdout.splitlines() if l.startswith("WONDER: ")]
        if run.returncode != 0 or not any(l.startswith("enregistré") or l.startswith("rien") for l in lines):
            errors.append(f"{label} : échec de la cuisson ({(run.stderr or run.stdout).strip()[-300:]})")
            continue
        library.reload()
        report.append(f"{label} préparé et cuit dans son fichier (à committer) :")
        report.extend("   " + l for l in lines)
    return report, errors


def bake_this_file():
    """Lancé en arrière-plan par bake_linked_plants, dans le fichier d'une plante."""
    context = bpy.context
    done, skipped, unchanged = bake_scene(context, context.scene.wonder_bake_size)
    for line in done + skipped:
        print("WONDER: " + line, flush=True)
    if done:
        bpy.ops.wm.save_mainfile()
        print("WONDER: enregistré", flush=True)
    else:
        print("WONDER: rien à faire", flush=True)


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
        # D'abord les plantes liées (cuites dans leur fichier), puis les matériaux de la scène.
        lines, errors = bake_linked_plants(context)
        for line in lines:
            self.report({"INFO"}, line)
        for line in errors:
            self.report({"WARNING"}, line)
        result = bpy.ops.wonder.bake_textures()
        if "FINISHED" not in result:
            return {"CANCELLED"}
        wonder_sync()
        export = bpy.data.collections["EXPORT"]
        # Un chemin d'export d'une autre machine ou vers un autre fichier : la page ne verrait rien.
        for path in fix_export_paths(export):
            self.report({"WARNING"}, f"Chemin d'export corrigé : {path} → {EXPORT_PATH} (enregistre scene.blend pour le garder)")
        # Export des animations : pour chaque image, Blender recalcule toute la scène, y compris les
        # maillages déformés (squelettes, modifiers lourds), dont l'échantillonnage n'a pas besoin.
        # Cette option de l'exporteur les met de côté pendant ce temps : export bien plus rapide.
        for exporter in export.exporters:
            for message in apply_fast_export(exporter.export_properties):
                self.report({"INFO"}, message + " (enregistre scene.blend pour le garder)")
        written, missing = ensure_environment_files(context.scene)
        for name in written:
            self.report({"INFO"}, f"Fond : {name} écrit dans 3d_assets/environment/ (il n'était qu'empaqueté) : committe-le")
        for name in missing:
            self.report({"WARNING"}, f"Fond : {name} introuvable (ni dans environment/, ni empaqueté) : la page ne l'affichera pas")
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
        layout.prop(context.scene, "wonder_bake_displacement")
        row = layout.row(align=True)
        row.operator(WONDER_OT_bake.bl_idname, icon="RENDER_STILL")
        row.operator(WONDER_OT_bake.bl_idname, text="", icon="FILE_REFRESH").force = True  # tout recuire
        layout.label(text="Inchangé depuis la dernière cuisson = sauté. ⟳ : tout recuire.")
        layout.operator(WONDER_OT_restore.bl_idname, icon="NODETREE")
        col = bpy.data.collections.get("EXPORT")
        if col:
            wrong = wrong_export_paths(col)
            if wrong:
                box = layout.box()
                box.label(text="Export All n'écrit pas public/models/scene.glb :", icon="ERROR")
                for path in wrong:
                    box.label(text=f"   {path[-60:]}")
                box.operator(WONDER_OT_fix_export_path.bl_idname, icon="FILE_REFRESH")
            layout.operator(WONDER_OT_bake_export.bl_idname, icon="EXPORT")


class WONDER_OT_decimate(bpy.types.Operator):
    bl_idname = "wonder.decimate"
    bl_label = "Alléger"
    bl_description = ("Ajoute un modifier Decimate réglé pour passer sous la limite de triangles. "
                      "Le maillage d'origine n'est pas touché : « Annuler » retire le modifier")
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
        self.report({"INFO"}, f"{obj.name} : Decimate {ratio:.3f} (le maillage d'origine est gardé). Vérifie la forme.")
        return {"FINISHED"}


class WONDER_OT_undo_decimate(bpy.types.Operator):
    bl_idname = "wonder.undo_decimate"
    bl_label = "Annuler"
    bl_description = "Retire le modifier Decimate ajouté par « Alléger » : l'objet retrouve toute sa géométrie"
    bl_options = {"REGISTER", "UNDO"}

    object_name: bpy.props.StringProperty()

    def execute(self, context):
        obj = bpy.data.objects.get(self.object_name)
        mod = obj and obj.modifiers.get(DECIMATE)
        if not mod:
            self.report({"ERROR"}, f"« {self.object_name} » n'a pas de modifier {DECIMATE}")
            return {"CANCELLED"}
        obj.modifiers.remove(mod)
        self.report({"INFO"}, f"{obj.name} : géométrie d'origine")
        return {"FINISHED"}


class WONDER_OT_reduce_texture(bpy.types.Operator):
    bl_idname = "wonder.reduce_texture"
    bl_label = "Réduire"
    bl_description = ("Crée une copie réduite de la texture (taille max, 8 bits, JPEG ou PNG) dans "
                      "3d_assets/textures/ et l'utilise à la place. L'original reste intact dans le .blend : "
                      "« Revenir à l'original » le rebranche")
    bl_options = {"REGISTER", "UNDO"}

    image_name: bpy.props.StringProperty()  # vide = toutes les textures signalées

    def execute(self, context):
        scene = context.scene
        if not bpy.data.filepath:
            self.report({"ERROR"}, "Enregistre d'abord le .blend : les copies sont rangées à côté de lui.")
            return {"CANCELLED"}
        if self.image_name:
            images = [bpy.data.images.get(self.image_name)]
        else:
            images = [im for im in export_images(scene) if texture_problems(im, scene.wonder_tex_max)]
        done = 0
        for image in images:
            if not image:
                continue
            if image.library:
                self.report({"WARNING"}, f"{image.name} vient de {bpy.path.basename(image.library.filepath)} : à réduire dans ce fichier-là")
                continue
            if ORIGINAL in image:  # déjà une copie : on repart de l'original (nouvelle taille ou format)
                image = restore_image(image) or image
            for copy in [im for im in bpy.data.images if im.get(ORIGINAL) == image.name]:
                restore_image(copy)  # un original déjà réduit : une seule copie à la fois
            before = image_bytes(image)
            reduced = reduce_image(image, scene.wonder_tex_max, scene.wonder_tex_format)
            self.report({"INFO"}, f"{image.name} : {before / MIB:.1f} → {image_bytes(reduced) / MIB:.1f} Mio ({reduced.name}, original gardé)")
            done += 1
        self.report({"INFO"}, f"{done} texture(s) remplacée(s) par une copie réduite. Export All pour alléger scene.glb.")
        return {"FINISHED"}


class WONDER_OT_restore_texture(bpy.types.Operator):
    bl_idname = "wonder.restore_texture"
    bl_label = "Revenir à l'original"
    bl_description = "Rebranche la texture d'origine à la place de sa copie réduite"
    bl_options = {"REGISTER", "UNDO"}

    image_name: bpy.props.StringProperty()  # vide = toutes les copies réduites

    def execute(self, context):
        if self.image_name:
            copies = [bpy.data.images.get(self.image_name)]
        else:
            copies = [im for im in bpy.data.images if ORIGINAL in im and not im.library]
        done = 0
        for copy in copies:
            if copy and ORIGINAL in copy:
                original = restore_image(copy)
                if original is None:
                    self.report({"WARNING"}, f"Original de « {copy.name} » introuvable : copie gardée")
                    continue
                done += 1
        self.report({"INFO"}, f"{done} texture(s) d'origine rebranchée(s). Export All pour mettre à jour scene.glb.")
        return {"FINISHED"}


class WONDER_PT_files(bpy.types.Panel):
    bl_label = "Poids : textures et fichiers"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Wonder"

    def draw(self, context):
        layout = self.layout
        scene = context.scene

        # Fichiers : pour information (aucune limite imposée)
        col = layout.column(align=True)
        for label, size in file_weights(scene):
            mib = size / MIB
            col.label(text=f"{label} : {mib:.1f} Mio", icon="INFO" if mib > FILE_WARN_MIB else "CHECKMARK")
        col.label(text="Alléger est un choix : tout ici est réversible.")

        # Textures des objets exportés
        layout.prop(scene, "wonder_tex_max")
        layout.prop(scene, "wonder_tex_format", expand=True)
        images = export_images(scene)
        heavy = [(im, texture_problems(im, scene.wonder_tex_max)) for im in images if ORIGINAL not in im]
        heavy = sorted([(im, p) for im, p in heavy if p], key=lambda row: -image_bytes(row[0]))
        col = layout.column(align=True)
        total = sum(image_bytes(im) for im in images)
        col.label(text=f"{len(images)} texture(s) exportée(s), {total / MIB:.1f} Mio")
        if not heavy:
            col.label(text="Aucune texture au-delà des limites", icon="CHECKMARK")
        for image, problems in heavy:
            row = col.row(align=True)
            packed = " (dans le .blend)" if image.packed_file else ""
            row.label(text=f"{image.name} : {', '.join(problems)}{packed}", icon="INFO")
            if image.library:
                row.label(text=f"← {bpy.path.basename(image.library.filepath)}", icon="LINKED")
            else:
                row.operator(WONDER_OT_reduce_texture.bl_idname, text="Réduire").image_name = image.name
        if len([im for im, _ in heavy if not im.library]) > 1:
            layout.operator(WONDER_OT_reduce_texture.bl_idname, text="Tout réduire", icon="IMAGE_DATA").image_name = ""

        # Copies réduites en place : on peut toujours revenir à l'original
        copies = [im for im in bpy.data.images if ORIGINAL in im and not im.library]
        if copies:
            col = layout.column(align=True)
            col.label(text="Copies réduites utilisées (originaux gardés) :", icon="IMAGE_DATA")
            for copy in copies:
                row = col.row(align=True)
                row.label(text=f"{copy.name} ← {copy[ORIGINAL]}")
                row.operator(WONDER_OT_restore_texture.bl_idname, text="", icon="LOOP_BACK").image_name = copy.name
            if len(copies) > 1:
                col.operator(WONDER_OT_restore_texture.bl_idname, text="Tout revenir aux originaux", icon="LOOP_BACK").image_name = ""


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
            col.label(text="Aucun objet au-delà de la limite", icon="CHECKMARK")
        for obj, count in report["heavy"]:
            row = col.row(align=True)
            row.label(text=f"{obj.name} : {fmt(count)}", icon="INFO")
            source = source_file(obj)
            if source:
                row.label(text=f"← {source}", icon="LINKED")
            else:
                row.operator(WONDER_OT_decimate.bl_idname, text="Alléger").object_name = obj.name

        if report["lightened"]:
            col = layout.column(align=True)
            col.label(text="Allégés par Decimate (maillage d'origine gardé) :", icon="MOD_DECIM")
            for obj, before, after in report["lightened"]:
                row = col.row(align=True)
                row.label(text=f"{obj.name} : {fmt(before)} → {fmt(after)}")
                row.operator(WONDER_OT_undo_decimate.bl_idname, text="", icon="LOOP_BACK").object_name = obj.name

        if report["orphans"]:
            col = layout.column(align=True)
            col.label(text=f"Maillages lourds inutilisés, gardés dans le .blend : {len(report['orphans'])}", icon="ORPHAN_DATA")
            for mesh, count in report["orphans"]:
                col.label(text=f"   {mesh.name} : {fmt(count)}")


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
        backward = root.get(f"direction_{self.state}") == "backward"
        scene.frame_set(frames[1] if backward else frames[0])
        if context.screen.is_animation_playing:
            bpy.ops.screen.animation_cancel(restore_frame=False)
        bpy.ops.screen.animation_play(reverse=backward)  # même sens que dans la page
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


class WONDER_OT_state_direction(bpy.types.Operator):
    bl_idname = "wonder.state_direction"
    bl_label = "Sens de lecture"
    bl_description = "Joue cet état du début à la fin (avant) ou de la fin au début (arrière) dans la page"
    bl_options = {"REGISTER", "UNDO"}

    state: bpy.props.StringProperty()
    direction: bpy.props.StringProperty()

    def execute(self, context):
        root = editable_plant(context, self)
        if not root:
            return {"CANCELLED"}
        prop = f"direction_{self.state}"
        if self.direction == "forward":
            root.pop(prop, None)  # avant = valeur par défaut : pas besoin de propriété
        else:
            root[prop] = self.direction
            root.id_properties_ui(prop).update(description="Sens de lecture dans la page : forward ou backward")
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
            # Sens de lecture : pour les deux façons d'animer.
            if state in frames or not frames:
                current_dir = root.get(f"direction_{state}", "forward")
                row = box.row(align=True)
                row.enabled = editable
                for direction, label, icon in (("forward", "Avant", "FORWARD"), ("backward", "Arrière", "BACK")):
                    op = row.operator(WONDER_OT_state_direction.bl_idname, text=label, icon=icon, depress=(current_dir == direction))
                    op.state, op.direction = state, direction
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


class WONDER_OT_choose_env_file(bpy.types.Operator):
    bl_idname = "wonder.choose_env_file"
    bl_label = "Choisir un fichier…"
    bl_description = ("Choisit une image (HDRI .hdr / .exr, ou .jpg / .png) : elle est copiée dans "
                      "3d_assets/environment/ pour que la page la charge. L'original n'est pas touché")

    filepath: bpy.props.StringProperty(subtype="FILE_PATH")
    filter_glob: bpy.props.StringProperty(default=HDRI_GLOB, options={"HIDDEN"})
    target: bpy.props.EnumProperty(items=[("env", "HDRI", ""), ("image", "Image de fond", "")])

    def invoke(self, context, event):
        if not bpy.data.filepath:
            self.report({"ERROR"}, "Enregistre d'abord le .blend : les fichiers sont rangés à côté de lui.")
            return {"CANCELLED"}
        self.filter_glob = HDRI_GLOB if self.target == "env" else IMAGE_GLOB
        context.window_manager.fileselect_add(self)
        return {"RUNNING_MODAL"}

    def execute(self, context):
        if not os.path.isfile(self.filepath):
            self.report({"ERROR"}, "Fichier introuvable")
            return {"CANCELLED"}
        path = copy_into_environment(self.filepath)
        scene = context.scene
        if self.target == "env":
            scene.wonder_env_file = path
            scene.wonder_env_mode = "hdri"
        else:
            scene.wonder_bg_image = path
            scene.wonder_bg_mode = "image"
        self.report({"INFO"}, f"{bpy.path.basename(path)} → {public_url(path)}")
        return {"FINISHED"}


class WONDER_OT_world_preview(bpy.types.Operator):
    bl_idname = "wonder.world_preview"
    bl_label = "Prévisualiser dans Blender"
    bl_description = ("Construit le World « WONDER_World » d'après ces réglages et l'utilise (vue Rendu). "
                      "Le World actuel est gardé : « Revenir au World d'avant » le remet")
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        build_preview_world(context.scene)
        return {"FINISHED"}


class WONDER_OT_world_restore(bpy.types.Operator):
    bl_idname = "wonder.world_restore"
    bl_label = "Revenir au World d'avant"
    bl_description = "Remet le World utilisé avant la prévisualisation"
    bl_options = {"REGISTER", "UNDO"}

    @classmethod
    def poll(cls, context):
        return PREVIOUS_WORLD in context.scene

    def execute(self, context):
        restore_previous_world(context.scene)
        return {"FINISHED"}


class WONDER_OT_env_from_world(bpy.types.Operator):
    bl_idname = "wonder.env_from_world"
    bl_label = "Reprendre l'HDRI du World"
    bl_description = "Reprend l'HDRI (Environment Texture), sa force et sa rotation depuis le World actuel"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        if not bpy.data.filepath:
            self.report({"ERROR"}, "Enregistre d'abord le .blend.")
            return {"CANCELLED"}
        message = read_world(context.scene)
        if message is None:
            self.report({"WARNING"}, "Le World actuel n'a pas d'Environment Texture avec une image.")
            return {"CANCELLED"}
        self.report({"INFO"}, message)
        return {"FINISHED"}


class WONDER_PT_environment(bpy.types.Panel):
    bl_label = "Fond et environnement (page)"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Wonder"

    def draw(self, context):
        layout = self.layout
        scene = context.scene
        if bpy.data.collections.get("EXPORT") is None:
            layout.label(text="Se règle dans scene.blend (collection EXPORT).", icon="INFO")
            return

        box = layout.box()
        box.label(text="Éclairage d'ambiance", icon="WORLD")
        box.prop(scene, "wonder_env_mode", expand=True)
        if scene.wonder_env_mode == "hdri" or scene.wonder_bg_mode == "hdri":
            row = box.row(align=True)
            row.label(text=bpy.path.basename(scene.wonder_env_file) or "aucun HDRI", icon="IMAGE_DATA")
            row.operator(WONDER_OT_choose_env_file.bl_idname, text="", icon="FILEBROWSER").target = "env"
            if scene.wonder_env_file and not public_url(scene.wonder_env_file):
                box.label(text="Hors de public/ : la page ne le trouvera pas", icon="ERROR")
            elif scene.wonder_env_file and not os.path.isfile(bpy.path.abspath(scene.wonder_env_file)):
                box.label(text="Fichier absent d'environment/ : Cuire + Export All", icon="ERROR")
                box.label(text="   l'écrira s'il est empaqueté, sinon rechoisis-le")
            box.operator(WONDER_OT_env_from_world.bl_idname, icon="IMPORT")
        if scene.wonder_env_mode == "hdri":
            box.prop(scene, "wonder_env_strength")
            box.prop(scene, "wonder_env_rotation")

        box = layout.box()
        box.label(text="Fond de la page", icon="IMAGE_BACKGROUND")
        box.prop(scene, "wonder_bg_mode", expand=True)
        if scene.wonder_bg_mode in {"color", "transparent", "image"}:
            box.prop(scene, "wonder_bg_color", text="Couleur" if scene.wonder_bg_mode == "color" else "Couleur (en attendant)")
        if scene.wonder_bg_mode == "hdri":
            if not scene.wonder_env_file:
                box.label(text="Choisis un HDRI ci-dessus", icon="ERROR")
            box.prop(scene, "wonder_bg_blur")
            box.prop(scene, "wonder_bg_strength")
        if scene.wonder_bg_mode == "image":
            row = box.row(align=True)
            row.label(text=bpy.path.basename(scene.wonder_bg_image) or "aucune image", icon="IMAGE_DATA")
            row.operator(WONDER_OT_choose_env_file.bl_idname, text="", icon="FILEBROWSER").target = "image"
            box.label(text="Image fixe derrière la scène 3D (comme un fond CSS)")
        if scene.wonder_bg_mode == "transparent":
            box.label(text="On voit le fond HTML de la page derrière la 3D")

        row = layout.row(align=True)
        row.operator(WONDER_OT_world_preview.bl_idname, icon="HIDE_OFF")
        row.operator(WONDER_OT_world_restore.bl_idname, text="", icon="LOOP_BACK")
        layout.label(text="Exporté avec scene.glb (Export All).")


CLASSES = (WONDER_OT_bake, WONDER_OT_restore, WONDER_OT_fix_export_path, WONDER_OT_bake_export, WONDER_PT_bake,
           WONDER_OT_decimate, WONDER_OT_undo_decimate, WONDER_PT_weight,
           WONDER_OT_reduce_texture, WONDER_OT_restore_texture, WONDER_PT_files,
           WONDER_PT_lights,
           WONDER_OT_choose_env_file, WONDER_OT_world_preview, WONDER_OT_world_restore,
           WONDER_OT_env_from_world, WONDER_PT_environment,
           WONDER_OT_state_define, WONDER_OT_state_frame, WONDER_OT_state_clear, WONDER_OT_state_preview,
           WONDER_OT_preview_stop, WONDER_OT_state_mode, WONDER_OT_state_direction, WONDER_PT_states,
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
    bpy.types.Scene.wonder_bake_displacement = bpy.props.BoolProperty(
        name="Displacement → normale", default=True,
        description=("Le glTF n'a pas de displacement : le cuire en relief dans la normal map "
                     "(décocher puis recuire pour revenir à la normale seule)"),
    )
    bpy.types.Scene.wonder_bake_size = bpy.props.IntProperty(
        name="Taille (px)", default=1024, min=64, max=8192,
        description="Largeur et hauteur des textures cuites",
    )
    bpy.types.Scene.wonder_tri_limit = bpy.props.IntProperty(
        name="Max triangles / objet", default=50000, min=1000, max=1000000,
        description="Au-delà, l'objet est signalé trop lourd (même limite que le contrôle du push)",
    )
    bpy.types.Scene.wonder_env_mode = bpy.props.EnumProperty(
        name="Éclairage", default="none",
        items=[("none", "Aucun", "Seules les lumières de la scène éclairent (comme jusqu'ici)"),
               ("hdri", "HDRI", "Une image HDRI éclaire la scène et se reflète sur les matériaux")],
    )
    bpy.types.Scene.wonder_env_file = bpy.props.StringProperty(
        name="HDRI", subtype="FILE_PATH", description="Fichier HDRI (dans 3d_assets/environment/)",
    )
    bpy.types.Scene.wonder_env_strength = bpy.props.FloatProperty(
        name="Force", default=1.0, min=0.0, soft_max=5.0, description="Intensité de l'éclairage de l'HDRI",
    )
    bpy.types.Scene.wonder_env_rotation = bpy.props.FloatProperty(
        name="Rotation", default=0.0, subtype="ANGLE", description="Rotation de l'HDRI autour de la verticale",
    )
    bpy.types.Scene.wonder_bg_mode = bpy.props.EnumProperty(
        name="Fond", default="color",
        items=[("color", "Couleur", "Une couleur unie"),
               ("hdri", "HDRI", "L'HDRI de l'éclairage, visible derrière la scène"),
               ("image", "Image", "Une image fixe derrière la scène (fond de page)"),
               ("transparent", "Transparent", "Le fond HTML de la page, derrière la 3D")],
    )
    bpy.types.Scene.wonder_bg_color = bpy.props.FloatVectorProperty(
        name="Couleur", subtype="COLOR_GAMMA", size=3, min=0.0, max=1.0, default=(1.0, 1.0, 1.0),
        description="Couleur du fond (telle qu'à l'écran, comme en CSS)",
    )
    bpy.types.Scene.wonder_bg_image = bpy.props.StringProperty(
        name="Image de fond", subtype="FILE_PATH", description="Image du fond de page (dans 3d_assets/environment/)",
    )
    bpy.types.Scene.wonder_bg_blur = bpy.props.FloatProperty(
        name="Flou", default=0.0, min=0.0, max=1.0, description="Flou de l'HDRI en fond (0 = net)",
    )
    bpy.types.Scene.wonder_bg_strength = bpy.props.FloatProperty(
        name="Luminosité du fond", default=1.0, min=0.0, soft_max=5.0, description="Luminosité de l'HDRI en fond",
    )
    bpy.types.Scene.wonder_tex_max = bpy.props.IntProperty(
        name="Texture max (px)", default=2048, min=256, max=8192,
        description="Côté le plus long d'une texture. Au-delà, elle est signalée (même limite que le contrôle du push)",
    )
    bpy.types.Scene.wonder_tex_format = bpy.props.EnumProperty(
        name="Format", default="JPEG",
        items=[("JPEG", "JPEG", "Bien plus léger (qualité 90). Choisi par défaut"),
               ("PNG", "PNG", "Sans perte, plus lourd. Automatique si la texture utilise la transparence")],
        description="Format des textures réduites",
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
    del bpy.types.Scene.wonder_bake_displacement
    del bpy.types.Scene.wonder_tri_limit
    del bpy.types.Scene.wonder_tex_max
    del bpy.types.Scene.wonder_env_mode
    del bpy.types.Scene.wonder_env_file
    del bpy.types.Scene.wonder_env_strength
    del bpy.types.Scene.wonder_env_rotation
    del bpy.types.Scene.wonder_bg_mode
    del bpy.types.Scene.wonder_bg_color
    del bpy.types.Scene.wonder_bg_image
    del bpy.types.Scene.wonder_bg_blur
    del bpy.types.Scene.wonder_bg_strength
    del bpy.types.Scene.wonder_tex_format
    del bpy.types.Scene.wonder_sim_state
    del bpy.types.Scene.wonder_sim_mode
    del bpy.types.Scene.wonder_sim_step


if __name__ == "__main__":
    register()
    import sys
    if LINKED_FLAG in sys.argv:  # lancé par « Cuire + Export All » sur le fichier d'une plante
        bake_this_file()
