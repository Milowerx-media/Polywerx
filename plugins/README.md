# Polywerx plug-ins

A plug-in is one `.js` file. Add it in Polywerx with **Plug-ins > Add Plug-in from File**, by dropping it on the viewport, or with **Add Plug-in from Web Address** (GitHub file pages work). It is kept in that browser and starts with Polywerx until you turn it off or remove it in the Plug-in Manager.

A plug-in runs inside the page and can see and change the scene, so only add ones from people you trust. If one stops Polywerx from starting, open the page with `#safe` at the end of the address.

Click **Get a starter plug-in** in the Plug-in Manager for a small working example.

## The shape of a plug-in

```js
Polywerx.registerPlugin({
  id: 'my-plugin', name: 'My Plug-in', version: '1.0', author: 'You', description: 'What it does.',
  setup(api) {
    // add buttons, panels and tools here
    return () => { /* optional: tidy up when it is turned off */ };
  }
});
```

The file cannot use `import`. Use `api.THREE` (three.js r160) and `api.loadScript(url)`.

## What `api` can do

| | |
|---|---|
| `addAction({ id, label, icon, key, check, run, shelf })` | An entry in the Plug-ins menu and a shelf button. `icon` is SVG path markup on a 24 by 24 grid. `shelf: false` leaves the button off. |
| `addPanel({ title, width, render(el), onClose })` | A floating panel. Returns `{ el, open(), close(), isOpen }`. The classes `row`, `btns`, `btn`, `btn primary`, `sec` and `note` match the rest of the app. |
| `useTool({ name, hint, down(e), move(e, dragging), up(e), leave(), key(e), exit() })`, `stopTool()` | Takes over the viewport. Return `true` from `down` to take the drag, or `false` to let the camera turn. |
| `addImporter({ ext, read(file) })` | Lets File > Import and drag and drop open more file types. |
| `on(event, fn)` | `frame` (seconds since the last frame), `select`, `beforeCommit`, `commit`, `load` (scene opened, undo, redo). |
| `objects()`, `get(id)`, `selection()`, `select(ids)` | Scene objects: `id`, `name`, `kind` (`mesh`, `joint`, `light`), `parentId`, `node` (the three.js object). Meshes also have `pm.verts` (`[[x,y,z]]`) and `pm.faces` (`[{ v: [indices], uv: [[u,v]] }]`). |
| `addMesh({ name, verts, faces, uvs, colors, color, like })` | Makes a normal, editable mesh. `like` copies another mesh's place and parent. |
| `updateMesh(o, { verts, faces })`, `removeObject(o)` | Change or delete a mesh. |
| `commit(label)` | Call after a change so undo and autosave pick it up. |
| `data(o)`, `setData(o, value)` | Your own settings on an object, saved in the scene file and covered by undo. |
| `storage.get(key)`, `storage.set(key, value)` | Your own settings in this browser. |
| `ray(e)`, `pick(e, o)` | A three.js raycaster aimed from a pointer event, and the hit on one object. |
| `importFile(file)`, `exportGLB()`, `saveGLB(name, [objects])`, `saveFile(name, data)` | Load a model, get the scene as a GLB, save three.js objects as a .glb, offer a download. |
| `toast(text)`, `modal(title, html, buttons)`, `loadScript(url)` | Messages, dialogs, outside libraries. |

`hair.js` in this folder is written with the same `api`, so it doubles as a large example.

## Linked programs

**Plug-ins > Link Another Program** adds any web app to the menu. An app that opens inside Polywerx can trade models with it by message:

```js
parent.postMessage({ type: 'polywerx:ready' }, '*');                 // hello, I can receive models
addEventListener('message', e => {
  if (e.data?.type === 'polywerx:model') useGlb(e.data.data);        // an ArrayBuffer holding a .glb
});
parent.postMessage({ type: 'polywerx:import', name: 'thing.glb', data: glbArrayBuffer }, '*');   // add this to the scene
```

Polywerx asks before it adds anything. It accepts `.glb`, `.gltf`, `.obj` and `.stl`.
