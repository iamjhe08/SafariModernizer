@echo off
rem Builds SafariModernizer on Windows through WSL (no GitHub needed).
rem Double-click, or run from a terminal in this folder. The .deb files end up in tweak\packages.
rem Edit DISTRO / THEOS_DIR below if yours are different.
set DISTRO=Ubuntu-24.04
set THEOS_DIR=/home/iamjhe/theos
wsl -d %DISTRO% -e bash -lc "export THEOS=%THEOS_DIR%; export PATH=$THEOS/toolchain/linux/iphone/bin:$PATH; cd \"$(wslpath '%CD%')\" && sed -i 's/\r$//' build.sh tweak/build-all.sh && sh ./build.sh"
if errorlevel 1 (echo. & echo Build failed. See the messages above.) else (echo. & echo Done: tweak\packages)
pause
