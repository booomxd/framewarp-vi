# Frame Warp SDK for GTA VI ports

`framewarp.dll` gives a port's own D3D12 renderer NVIDIA Reflex 2 Frame Warp through a small C API: no ReShade, no hooks. Each finished frame is turned to the newest camera just before it is presented.

**No NVIDIA files ship here.** Your players supply `nvngx_latewarp.dll` from their own Steam copy of THE FINALS (`scripts\get-frame-warp-file.cmd` downloads just that file). The SDK reports a missing DLL as `FW_ERR_DLL_NOT_FOUND`, so a port can leave Frame Warp off and say why.

> **Status:** builds, and its error paths are tested without a GPU (`sdk/rust/framewarp/examples/check.rs`). The warp itself has not yet run in a GTA VI port. If you integrate it, please open an issue with what you saw.

| | |
|---|---|
| Header | `sdk/include/framewarp.h` (C, MIT) |
| Library | `framewarp.dll` + `framewarp.lib`, built by `sdk\build.bat` |
| Rust | `sdk/rust/framewarp`, no dependencies, loads the DLL at run time |
| Needs | Windows x64, D3D12, an NVIDIA RTX card, `nvngx_latewarp.dll` |

## The API

```c
fw_context *fw = NULL;
fw_create_info info = { sizeof info, device, L"C:\\Game\\latewarp", L"C:\\Game\\logs", my_log, NULL };
if (fw_create(&info, &fw) != FW_OK) { /* leave Frame Warp off; fw_status-style text went to my_log */ }

/* every frame, after the 3D picture (and HUD) is finished, before the present: */
fw_frame f = { sizeof f };
f.command_list = list;
f.color = hudless;  f.depth = depth;  f.output = warped;
f.backbuffer = with_hud;  f.ui_color_alpha = hud_layer;        /* optional, both or neither */
f.width = 1920;  f.height = 1080;  f.depth_inverted = 1;
f.rendered_world_to_view = cam_drawn.view;  f.rendered_view_to_clip = cam_drawn.proj;
f.target_world_to_view   = cam_now.view;    f.target_view_to_clip   = cam_now.proj;
fw_result r = fw_evaluate(fw, &f);  /* records into `list`; present `warped` */

/* shutdown, GPU idle: */
fw_destroy(fw);
```

```rust
let lib = framewarp::Framewarp::load(Path::new("framewarp.dll"))?;      // Err: leave it off
let mut fw = unsafe { lib.create(device.as_raw(), &latewarp_dir, &log_dir, None, null_mut()) }?;
let frame = framewarp::Frame::new(list.as_raw(), hudless.as_raw(), depth.as_raw(), warped.as_raw(),
                                  (1920, 1080), (&drawn_view, &drawn_proj), (&now_view, &now_proj));
unsafe { fw.evaluate(&frame) }?;
```

## What your port has to provide

1. **The camera the frame was drawn with**, as world-to-view and view-to-clip matrices: 16 floats each, row-major, row-vector convention (`clip = world * view * proj`), without jitter. Ports that already feed Streamline have these as `sl::Constants`.
2. **The camera to warp to.** The game decides its camera at the start of a frame; Frame Warp's point is to show where the player aims *now*. Rebuild the view matrix from the latest mouse or stick input since that frame started. This is the one part only your port can do, because only it knows how input turns its camera.
3. **Depth** for the same frame, the part of the texture that holds it (`depth_width` × `depth_height`), and whether it is inverted.
4. **The picture without the HUD**, if you have it, plus the picture with the HUD and the HUD layer, so the HUD stays still while the world turns. Without them, pass the full picture as `color` and the HUD warps along with it.
5. **Resource states:** every input in `D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE`, `output` in `D3D12_RESOURCE_STATE_UNORDERED_ACCESS`, all `width` × `height`.

## Rules that bite

- **One context per device, one thread.** Contexts are not thread-safe.
- **NGX replaces the command list's descriptor heaps** during `fw_evaluate`: set yours again after it.
- **Streamline and NGX can stay.** `fw_create` joins an NGX that Streamline already started and never shuts it down.
- **Frame generation:** NVIDIA says Frame Warp is not compatible with it. Turn frame generation off while Frame Warp is on, or warp only the frames your port presents itself.
- **Release with the GPU idle:** `fw_release_feature` (on a resize) and `fw_destroy`.
- **Single-player only.** Never ship it enabled in anything with anti-cheat.

## Building

```bat
sdk\build.bat
```

Needs Visual Studio 2022 or newer with the C++ tools, and Git with Git LFS (the NGX SDK headers come from NVIDIA's public Streamline repository at build time). Then check the bindings without a GPU:

```bat
cd sdk\rust\framewarp
cargo run --example check -- ..\..\build\framewarp.dll
```

## Credits

The NGX wrapper (`src/latewarp.cpp`) and how Frame Warp is driven come from [chasmlol/reflex2-framewarp-reshade](https://github.com/chasmlol/reflex2-framewarp-reshade) and [reflex2-warp-lab](https://github.com/chasmlol/reflex2-warp-lab) (MIT). Frame Warp itself is NVIDIA's.
