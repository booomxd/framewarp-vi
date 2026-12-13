@echo off
rem Builds the native SDK: sdk\build\framewarp.dll and framewarp.lib (C API in sdk\include\framewarp.h).
rem Needs Visual Studio 2022 or newer (or its Build Tools) with "Desktop development with C++", and Git with Git LFS.
setlocal

call "%~dp0..\scripts\fetch-deps.bat" || exit /b 1

set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
if not exist "%VSWHERE%" (
    echo Visual Studio was not found. Install Visual Studio or its Build Tools with the C++ workload.
    exit /b 1
)
set "VSDIR="
for /f "usebackq delims=" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSDIR=%%i"
if not defined VSDIR (
    echo No Visual Studio installation with the C++ tools was found.
    exit /b 1
)
set "PATH=%PATH%;%ProgramFiles(x86)%\Microsoft Visual Studio\Installer"
call "%VSDIR%\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1

cd /d "%~dp0"
if not exist build mkdir build
set "NGX=..\deps\Streamline\external\ngx-sdk"
cl /nologo /std:c++20 /O2 /EHsc /MD /LD /W3 /permissive- /D_CRT_SECURE_NO_WARNINGS /I "%NGX%\include" src\framewarp_c.cpp ..\src\latewarp.cpp /Fo:build\ /Fe:build\framewarp.dll /link /NOLOGO /IMPLIB:build\framewarp.lib "%NGX%\lib\Windows_x86_64\nvsdk_ngx_d.lib" d3d12.lib advapi32.lib user32.lib version.lib || exit /b 1
echo.
echo Built %~dp0build\framewarp.dll
