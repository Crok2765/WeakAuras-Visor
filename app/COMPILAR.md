# WeakAuras Visor para PC

Código del programa `WeakAurasVisor.exe`. Es un servidor local escrito en Go que:

- sirve la misma página que GitHub Pages (copiada en `app/web/` al compilar),
- lee los `WeakAuras.lua` de `WTF\Account\*\SavedVariables`,
- lee iconos y texturas del juego (archivos sueltos y MPQ; formatos BLP y TGA) y los entrega como PNG,
- abre una ventana propia con Edge, Chrome o Brave en modo aplicación y se cierra al cerrar la ventana.

## Compilar

Con Go 1.22 o superior, desde la raíz del repositorio:

```
mkdir app\web
xcopy /E /I index.html app\web\ & xcopy /E /I js app\web\js & xcopy /E /I data app\web\data & xcopy /E /I assets app\web\assets
cd app
set GOOS=windows& set GOARCH=amd64
go build -trimpath -ldflags "-s -w -H windowsgui" -o WeakAurasVisor.exe .
```

Para publicar una versión nueva: sube el `.exe` en *Releases* con la etiqueta `vX.Y.Z` y cambia `Version` en `main.go`.
El programa avisa solo cuando hay una Release más nueva.

El icono del programa (logo.ico) va dentro de rsrc_windows_amd64.syso; Go lo incluye solo al compilar para Windows.
