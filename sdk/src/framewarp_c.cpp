// framewarp.dll: the C API in framewarp.h over Latewarp (src/latewarp.cpp), the add-on's NGX wrapper.
#define FW_BUILD
#include "../include/framewarp.h"
#include "../../src/latewarp.h"

#include <d3d12.h>
#include <cstdarg>
#include <cstdio>
#include <filesystem>
#include <mutex>
#include <new>
#include <string>

// The Rust bindings (sdk/rust) assert the same sizes: change both together.
static_assert(sizeof(void *) != 8 || sizeof(fw_create_info) == 48, "fw_create_info layout");
static_assert(sizeof(void *) != 8 || sizeof(fw_frame) == 128, "fw_frame layout");

struct fw_context {
    Latewarp warp;
    fw_log_fn log = nullptr;
    void *log_user = nullptr;
    std::string status = "not initialised";
};

namespace {
// latewarp.cpp logs through logf(); route it to whichever context is calling.
std::mutex g_log_lock;
fw_context *g_logging = nullptr;

struct Logging {
    std::lock_guard<std::mutex> hold{g_log_lock};
    explicit Logging(fw_context *ctx) { g_logging = ctx; }
    ~Logging() { g_logging = nullptr; }
};

bool sized(uint32_t got, size_t want) { return got == static_cast<uint32_t>(want); }
}  // namespace

void logf(const char *fmt, ...) {
    fw_context *ctx = g_logging;
    if (ctx == nullptr || ctx->log == nullptr) return;
    char line[1024];
    va_list args;
    va_start(args, fmt);
    vsnprintf(line, sizeof(line), fmt, args);
    va_end(args);
    ctx->log(ctx->log_user, line);
}

extern "C" {

FW_API uint32_t fw_version(void) { return FW_VERSION; }

FW_API fw_result fw_create(const fw_create_info *info, fw_context **out) {
    if (out == nullptr) return FW_ERR_INVALID_ARG;
    *out = nullptr;
    if (info == nullptr || !sized(info->struct_size, sizeof(fw_create_info)) || info->d3d12_device == nullptr ||
        info->latewarp_dir == nullptr || info->log_dir == nullptr)
        return FW_ERR_INVALID_ARG;

    auto *ctx = new (std::nothrow) fw_context;
    if (ctx == nullptr) return FW_ERR_NOT_READY;
    ctx->log = info->log;
    ctx->log_user = info->log_user;

    std::error_code ec;
    if (!std::filesystem::is_regular_file(std::filesystem::path(info->latewarp_dir) / L"nvngx_latewarp.dll", ec)) {
        if (ctx->log) ctx->log(ctx->log_user, "Frame Warp: nvngx_latewarp.dll is not in latewarp_dir");
        delete ctx;
        return FW_ERR_DLL_NOT_FOUND;
    }
    bool ok;
    {
        Logging logging(ctx);
        ok = ctx->warp.init(static_cast<ID3D12Device *>(info->d3d12_device), info->latewarp_dir, info->log_dir);
    }
    if (!ok) {
        delete ctx;
        return FW_ERR_NGX;
    }
    *out = ctx;
    return FW_OK;
}

FW_API fw_result fw_evaluate(fw_context *ctx, const fw_frame *f) {
    if (ctx == nullptr || f == nullptr || !sized(f->struct_size, sizeof(fw_frame)) || f->command_list == nullptr)
        return FW_ERR_INVALID_ARG;
    if (!ctx->warp.ready()) return FW_ERR_NOT_READY;
    if (f->color == nullptr || f->depth == nullptr || f->output == nullptr || f->width == 0 || f->height == 0 ||
        f->rendered_world_to_view == nullptr || f->rendered_view_to_clip == nullptr || f->target_world_to_view == nullptr ||
        f->target_view_to_clip == nullptr || ((f->backbuffer == nullptr) != (f->ui_color_alpha == nullptr)))
        return FW_ERR_INVALID_ARG;

    WarpInputs in;
    in.colour = static_cast<ID3D12Resource *>(f->color);
    in.depth = static_cast<ID3D12Resource *>(f->depth);
    in.output = static_cast<ID3D12Resource *>(f->output);
    in.backbuffer = static_cast<ID3D12Resource *>(f->backbuffer);
    in.uiColorAlpha = static_cast<ID3D12Resource *>(f->ui_color_alpha);
    in.noWarpMask = static_cast<ID3D12Resource *>(f->no_warp_mask);
    in.maskWidth = f->mask_width;
    in.maskHeight = f->mask_height;
    in.width = f->width;
    in.height = f->height;
    in.depthWidth = f->depth_width;
    in.depthHeight = f->depth_height;
    in.depthInverted = f->depth_inverted != 0;
    in.renderedWorldToView = f->rendered_world_to_view;
    in.renderedViewToClip = f->rendered_view_to_clip;
    in.targetWorldToView = f->target_world_to_view;
    in.targetViewToClip = f->target_view_to_clip;

    Logging logging(ctx);
    if (ctx->warp.evaluate(static_cast<ID3D12GraphicsCommandList *>(f->command_list), in)) return FW_OK;
    return ctx->warp.ready() ? FW_ERR_NGX : FW_ERR_NOT_READY;
}

FW_API void fw_release_feature(fw_context *ctx) {
    if (ctx != nullptr) ctx->warp.releaseFeature();
}

FW_API void fw_destroy(fw_context *ctx) {
    if (ctx == nullptr) return;
    ctx->warp.releaseFeature();
    delete ctx;
}

FW_API const char *fw_status(const fw_context *ctx) {
    if (ctx == nullptr) return "no context";
    auto *c = const_cast<fw_context *>(ctx);
    c->status = c->warp.status();
    return c->status.c_str();
}

FW_API uint32_t fw_last_ngx_result(const fw_context *ctx) { return ctx != nullptr ? ctx->warp.lastResult() : 0; }

}  // extern "C"
