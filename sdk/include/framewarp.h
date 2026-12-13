/*
 * framewarp.h: NVIDIA Reflex 2 Frame Warp for GTA VI PC ports, as a plain C API.
 *
 * framewarp.dll wraps NVIDIA's Frame Warp runtime (nvngx_latewarp.dll, NGX feature 15) so a port's
 * own D3D12 renderer can warp each finished frame to the newest camera just before it is presented.
 * No NVIDIA files ship with it: the player supplies nvngx_latewarp.dll (from THE FINALS).
 *
 * Usage, once per D3D12 device:
 *   fw_create()   after the device exists (NGX may already be initialised by Streamline; that is fine)
 *   fw_evaluate() once per frame, on a command list that runs before the present
 *   fw_destroy()  with the GPU idle
 *
 * Threading: a context is not thread-safe; call it from one thread, or serialise the calls.
 * Matrices: 16 floats, row-major, row-vector convention: clip = worldPos * WorldToView * ViewToClip.
 * MIT licensed, like the add-on this comes from (chasmlol/reflex2-framewarp-reshade).
 */
#ifndef FRAMEWARP_H
#define FRAMEWARP_H

#include <stdint.h>
#include <wchar.h>

#ifdef __cplusplus
extern "C" {
#endif

#if defined(FW_BUILD)
#define FW_API __declspec(dllexport)
#else
#define FW_API __declspec(dllimport)
#endif

/* Version of this header: major << 16 | minor. fw_version() returns the DLL's. */
#define FW_VERSION ((1u << 16) | 0u)

typedef enum fw_result {
    FW_OK = 0,
    FW_ERR_INVALID_ARG = 1,      /* a required pointer is null or a struct_size is wrong */
    FW_ERR_DLL_NOT_FOUND = 2,    /* nvngx_latewarp.dll is not in latewarp_dir */
    FW_ERR_NGX = 3,              /* NVIDIA's runtime refused: see fw_status() and fw_last_ngx_result() */
    FW_ERR_NOT_READY = 4         /* fw_create failed earlier; this context cannot warp */
} fw_result;

typedef struct fw_context fw_context;

/* Receives one line of log text (UTF-8, no newline). May be called from fw_create and fw_evaluate. */
typedef void (*fw_log_fn)(void *user, const char *line);

typedef struct fw_create_info {
    uint32_t struct_size;        /* sizeof(fw_create_info) */
    void *d3d12_device;          /* ID3D12Device* */
    const wchar_t *latewarp_dir; /* folder that holds nvngx_latewarp.dll */
    const wchar_t *log_dir;      /* writable folder for NGX's own logs */
    fw_log_fn log;               /* optional */
    void *log_user;              /* passed back to log */
} fw_create_info;

typedef struct fw_frame {
    uint32_t struct_size;        /* sizeof(fw_frame) */
    void *command_list;          /* ID3D12GraphicsCommandList*; NGX replaces its descriptor heaps */

    /* Resources (ID3D12Resource*). Inputs in D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE,
       output in D3D12_RESOURCE_STATE_UNORDERED_ACCESS. */
    void *color;                 /* the picture to warp, without the HUD if you have one */
    void *depth;                 /* device depth; the red channel is read raw */
    void *output;                /* receives the warped picture, width x height */
    void *backbuffer;            /* optional, with ui_color_alpha: the picture WITH the HUD */
    void *ui_color_alpha;        /* optional, with backbuffer: the HUD's colour and alpha; the HUD stays put */
    void *no_warp_mask;          /* optional: red above zero marks pixels to leave where they are */

    uint32_t width, height;             /* picture and output */
    uint32_t depth_width, depth_height; /* the part of the depth texture that holds the frame; 0 = width, height */
    uint32_t mask_width, mask_height;   /* the part of no_warp_mask that covers the picture */
    uint32_t depth_inverted;            /* 1 if near is 1.0 and far is 0.0 */

    /* The camera the picture was drawn with, and the camera to warp to (usually from the newest input). */
    const float *rendered_world_to_view;
    const float *rendered_view_to_clip;
    const float *target_world_to_view;
    const float *target_view_to_clip;
} fw_frame;

FW_API uint32_t fw_version(void);

FW_API fw_result fw_create(const fw_create_info *info, fw_context **out);

/* Records one warp into frame->command_list. Execute that list before you present `output`. */
FW_API fw_result fw_evaluate(fw_context *ctx, const fw_frame *frame);

/* Frees NVIDIA's feature (it is made again at the next fw_evaluate). The GPU must be idle. */
FW_API void fw_release_feature(fw_context *ctx);

/* Frees the context. The GPU must be idle. NGX itself is left running for anyone else using it. */
FW_API void fw_destroy(fw_context *ctx);

/* A short human-readable status ("ready", "ok", or what failed). Valid until the next call on ctx. */
FW_API const char *fw_status(const fw_context *ctx);

/* The last raw NVSDK_NGX_Result, for bug reports. */
FW_API uint32_t fw_last_ngx_result(const fw_context *ctx);

#ifdef __cplusplus
}
#endif

#endif /* FRAMEWARP_H */
