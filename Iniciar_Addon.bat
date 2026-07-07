@echo off
title HentaiLA Stremio Add-on
color 0b

echo ============================================================
echo           🎌 HentaiLA Stremio Add-on (Direct Play) 🎌
echo ============================================================
echo.

:: Verificar si Node.js está instalado
node -v >nul 2>&1
if %errorlevel% neq 0 (
    color 0c
    echo [ERROR] Node.js no esta instalado en tu sistema.
    echo Por favor, descarga e instala Node.js desde: https://nodejs.org/
    echo.
    pause
    exit
)

:: Verificar si existe la carpeta node_modules, si no, instalar dependencias
if not exist "node_modules\" (
    echo [INFO] No se encontro la carpeta node_modules. Instalando dependencias...
    echo Esto puede tomar unos segundos la primera vez...
    echo.
    call npm install
    if %errorlevel% neq 0 (
        color 0c
        echo [ERROR] Hubo un problema al instalar las dependencias con 'npm install'.
        pause
        exit
    )
    echo.
    echo [OK] Dependencias instaladas con exito!
    echo.
)

echo [INFO] Iniciando el servidor del Add-on...
echo.
call npm start

echo.
echo [INFO] Servidor detenido.
pause
