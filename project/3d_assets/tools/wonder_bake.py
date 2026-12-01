"""Wonder Room : cuire (bake) les textures procédurales en images, pour l'export glTF → three.js.

Le glTF n'exporte pas les nodes procéduraux (Noise, Voronoi, ColorRamp, Bump…) : seulement des
Image Texture branchées sur le Principled BSDF. Cet outil :

  1. trouve les matériaux dont Base Color, Roughness ou Normal sont branchées sur du procédural ;
  2. cuit chacune de ces entrées dans une image PNG (Cycles), rangée dans 3d_assets/textures/ ;
  3. branche les images à la place du procédural (le réseau procédural reste dans le matériau) ;
  4. « Revenir au procédural » rebranche le réseau d'origine pour le modifier, puis on recuit.

Un matériau ne se cuit que dans le .blend qui le possède : les matériaux des plantes, liés dans
scene.blend, se cuisent dans leur plant_<couleur>.blend.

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
import os

import bpy

PROP = "wonder_bake"        # propriété du matériau : branchements procéduraux d'origine (JSON)
PREFIX = "WB_"              # nodes ajoutés par l'outil
TEXTURE_DIR = "//textures"  # relatif au .blend : 3d_assets/textures/

# Entrées du Principled BSDF qu'on sait cuire, et comment.
PASSES = {
    "Base Color": {"type": "DIFFUSE", "suffix": "color", "colorspace": "sRGB"},
    "Roughness": {"type": "ROUGHNESS", "suffix": "roughness", "colorspace": "Non-Color"},
    "Normal": {"type": "NORMAL", "suffix": "normal", "colorspace": "Non-Color"},
}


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
        export = bpy.data.collections["EXPORT"]
        layer = context.view_layer.layer_collection.children.get("EXPORT")
        if layer:
            context.view_layer.active_layer_collection = layer
        with context.temp_override(collection=export):
            bpy.ops.collection.export_all()
        self.report({"INFO"}, "Cuisson et export terminés")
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


CLASSES = (WONDER_OT_bake, WONDER_OT_restore, WONDER_OT_bake_export, WONDER_PT_bake)


def register():
    # Relancer le script (ou rouvrir scene.blend) ne doit pas doubler l'onglet.
    for cls in CLASSES:
        old = getattr(bpy.types, cls.__name__, None)
        if old is not None:
            bpy.utils.unregister_class(old)
        bpy.utils.register_class(cls)
    bpy.types.Scene.wonder_bake_size = bpy.props.IntProperty(
        name="Taille (px)", default=1024, min=64, max=8192,
        description="Largeur et hauteur des textures cuites",
    )


def unregister():
    for cls in reversed(CLASSES):
        if getattr(bpy.types, cls.__name__, None) is not None:
            bpy.utils.unregister_class(cls)
    del bpy.types.Scene.wonder_bake_size


if __name__ == "__main__":
    register()
