//! Bindings to `framewarp.dll` (see `sdk/include/framewarp.h`): NVIDIA Reflex 2 Frame Warp for a
//! port's own D3D12 renderer.
//!
//! The DLL is loaded at run time with [`Framewarp::load`], so a port still starts without it and
//! simply leaves Frame Warp off. No dependencies: resources and devices are passed as raw COM
//! pointers (`as_raw()` from the `windows` crate, or your own).
//!
//! Matrices are 16 `f32`, row-major, row-vector convention: `clip = world * world_to_view * view_to_clip`.

use std::ffi::{c_char, c_void, CStr, OsStr};
use std::fmt;
use std::os::windows::ffi::OsStrExt;
use std::path::Path;

/// The header version these bindings were written against: `major << 16 | minor`.
pub const HEADER_VERSION: u32 = 1 << 16;

#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FwResult {
    Ok = 0,
    InvalidArg = 1,
    DllNotFound = 2,
    Ngx = 3,
    NotReady = 4,
}

pub type LogFn = unsafe extern "C" fn(user: *mut c_void, line: *const c_char);

#[repr(C)]
pub struct CreateInfo {
    pub struct_size: u32,
    pub d3d12_device: *mut c_void,
    pub latewarp_dir: *const u16,
    pub log_dir: *const u16,
    pub log: Option<LogFn>,
    pub log_user: *mut c_void,
}

// framewarp_c.cpp asserts the same sizes: change both together.
const _: () = assert!(std::mem::size_of::<CreateInfo>() == 48 && std::mem::size_of::<Frame>() == 128);

/// One frame to warp. See `framewarp.h` for each field; build it with [`Frame::new`].
#[repr(C)]
pub struct Frame {
    pub struct_size: u32,
    pub command_list: *mut c_void,
    pub color: *mut c_void,
    pub depth: *mut c_void,
    pub output: *mut c_void,
    pub backbuffer: *mut c_void,
    pub ui_color_alpha: *mut c_void,
    pub no_warp_mask: *mut c_void,
    pub width: u32,
    pub height: u32,
    pub depth_width: u32,
    pub depth_height: u32,
    pub mask_width: u32,
    pub mask_height: u32,
    pub depth_inverted: u32,
    pub rendered_world_to_view: *const f32,
    pub rendered_view_to_clip: *const f32,
    pub target_world_to_view: *const f32,
    pub target_view_to_clip: *const f32,
}

impl Frame {
    /// A frame with every optional field empty.
    pub fn new(
        command_list: *mut c_void,
        color: *mut c_void,
        depth: *mut c_void,
        output: *mut c_void,
        size: (u32, u32),
        rendered: (&[f32; 16], &[f32; 16]),
        target: (&[f32; 16], &[f32; 16]),
    ) -> Self {
        Frame {
            struct_size: std::mem::size_of::<Frame>() as u32,
            command_list,
            color,
            depth,
            output,
            backbuffer: std::ptr::null_mut(),
            ui_color_alpha: std::ptr::null_mut(),
            no_warp_mask: std::ptr::null_mut(),
            width: size.0,
            height: size.1,
            depth_width: 0,
            depth_height: 0,
            mask_width: 0,
            mask_height: 0,
            depth_inverted: 0,
            rendered_world_to_view: rendered.0.as_ptr(),
            rendered_view_to_clip: rendered.1.as_ptr(),
            target_world_to_view: target.0.as_ptr(),
            target_view_to_clip: target.1.as_ptr(),
        }
    }
}

#[derive(Debug)]
pub enum LoadError {
    /// `framewarp.dll` could not be loaded (Windows error code).
    Library(u32),
    /// The DLL lacks a function these bindings need: it is not framewarp.dll, or too old.
    Missing(&'static str),
    /// The DLL's major version differs from [`HEADER_VERSION`]'s.
    Version(u32),
}

impl fmt::Display for LoadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LoadError::Library(code) => write!(f, "could not load framewarp.dll (Windows error {code})"),
            LoadError::Missing(name) => write!(f, "framewarp.dll has no {name}"),
            LoadError::Version(v) => write!(f, "framewarp.dll is version {}.{}, these bindings need {}.x", v >> 16, v & 0xFFFF, HEADER_VERSION >> 16),
        }
    }
}

impl std::error::Error for LoadError {}

type Module = *mut c_void;

#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryW(name: *const u16) -> Module;
    fn GetProcAddress(module: Module, name: *const c_char) -> *mut c_void;
    fn FreeLibrary(module: Module) -> i32;
    fn GetLastError() -> u32;
}

struct Fns {
    version: unsafe extern "C" fn() -> u32,
    create: unsafe extern "C" fn(*const CreateInfo, *mut *mut c_void) -> FwResult,
    evaluate: unsafe extern "C" fn(*mut c_void, *const Frame) -> FwResult,
    release_feature: unsafe extern "C" fn(*mut c_void),
    destroy: unsafe extern "C" fn(*mut c_void),
    status: unsafe extern "C" fn(*const c_void) -> *const c_char,
    last_ngx_result: unsafe extern "C" fn(*const c_void) -> u32,
}

/// The loaded `framewarp.dll`. Keep it alive as long as any [`Context`] made from it.
pub struct Framewarp {
    module: Module,
    fns: Fns,
}

fn wide(s: &OsStr) -> Vec<u16> {
    s.encode_wide().chain(std::iter::once(0)).collect()
}

impl Framewarp {
    /// Loads `framewarp.dll` from `path` (a file path, or a bare name to use the DLL search order).
    pub fn load(path: &Path) -> Result<Self, LoadError> {
        let name = wide(path.as_os_str());
        // SAFETY: a valid NUL-terminated wide string.
        let module = unsafe { LoadLibraryW(name.as_ptr()) };
        if module.is_null() {
            return Err(LoadError::Library(unsafe { GetLastError() }));
        }
        macro_rules! get {
            ($name:literal) => {{
                // SAFETY: the name is NUL-terminated; the signature matches framewarp.h.
                let p = unsafe { GetProcAddress(module, concat!($name, "\0").as_ptr().cast()) };
                if p.is_null() {
                    unsafe { FreeLibrary(module) };
                    return Err(LoadError::Missing($name));
                }
                unsafe { std::mem::transmute::<*mut c_void, _>(p) }
            }};
        }
        let fns = Fns {
            version: get!("fw_version"),
            create: get!("fw_create"),
            evaluate: get!("fw_evaluate"),
            release_feature: get!("fw_release_feature"),
            destroy: get!("fw_destroy"),
            status: get!("fw_status"),
            last_ngx_result: get!("fw_last_ngx_result"),
        };
        let lib = Framewarp { module, fns };
        let v = lib.version();
        if v >> 16 != HEADER_VERSION >> 16 {
            return Err(LoadError::Version(v));
        }
        Ok(lib)
    }

    /// The DLL's version: `major << 16 | minor`.
    pub fn version(&self) -> u32 {
        unsafe { (self.fns.version)() }
    }

    /// Creates a context for `device` (an `ID3D12Device*`). `latewarp_dir` holds `nvngx_latewarp.dll`.
    ///
    /// # Safety
    /// `device` must be a live `ID3D12Device*` for as long as the context exists.
    pub unsafe fn create(&self, device: *mut c_void, latewarp_dir: &Path, log_dir: &Path, log: Option<LogFn>, log_user: *mut c_void) -> Result<Context<'_>, FwResult> {
        let dir = wide(latewarp_dir.as_os_str());
        let logs = wide(log_dir.as_os_str());
        let info = CreateInfo {
            struct_size: std::mem::size_of::<CreateInfo>() as u32,
            d3d12_device: device,
            latewarp_dir: dir.as_ptr(),
            log_dir: logs.as_ptr(),
            log,
            log_user,
        };
        let mut raw = std::ptr::null_mut();
        match (self.fns.create)(&info, &mut raw) {
            FwResult::Ok => Ok(Context { lib: self, raw }),
            err => Err(err),
        }
    }
}

impl Drop for Framewarp {
    fn drop(&mut self) {
        unsafe { FreeLibrary(self.module) };
    }
}

/// One Frame Warp context, for one D3D12 device. Not thread-safe: use it from one thread.
pub struct Context<'a> {
    lib: &'a Framewarp,
    raw: *mut c_void,
}

impl Context<'_> {
    /// Records one warp into `frame.command_list`.
    ///
    /// # Safety
    /// Every pointer in `frame` must be live and in the states `framewarp.h` names.
    pub unsafe fn evaluate(&mut self, frame: &Frame) -> Result<(), FwResult> {
        match (self.lib.fns.evaluate)(self.raw, frame) {
            FwResult::Ok => Ok(()),
            err => Err(err),
        }
    }

    /// Frees NVIDIA's feature; it is made again at the next evaluate.
    ///
    /// # Safety
    /// The GPU must be idle.
    pub unsafe fn release_feature(&mut self) {
        (self.lib.fns.release_feature)(self.raw)
    }

    pub fn status(&self) -> String {
        // SAFETY: fw_status returns a NUL-terminated string valid until the next call on this context.
        unsafe { CStr::from_ptr((self.lib.fns.status)(self.raw)) }.to_string_lossy().into_owned()
    }

    pub fn last_ngx_result(&self) -> u32 {
        unsafe { (self.lib.fns.last_ngx_result)(self.raw) }
    }
}

impl Drop for Context<'_> {
    /// Destroys the context. Drop it only with the GPU idle.
    fn drop(&mut self) {
        unsafe { (self.lib.fns.destroy)(self.raw) }
    }
}
