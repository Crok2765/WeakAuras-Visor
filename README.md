# Visor de WeakAuras 3.3.5a

Página web para ver cómo se verá una WeakAura **antes de importarla** en WoW 3.3.5a (WotLK).

- Pega una cadena de importación (`!WA:2!…` o `!…`) o abre tu `WeakAuras.lua` de `WTF\Account\TU_CUENTA\SavedVariables`.
- Se dibuja en una pantalla de juego simulada (1920×1080 o 1366×768): iconos, barras, textos, texturas, grupos y grupos dinámicos.
- Pulsa un elemento para verlo solo y consultar sus disparadores, condiciones de carga y anclaje.
- Las auras de clase se pueden filtrar por rama de talentos.
- **Compartir** guarda la cadena en Supabase y da un enlace corto (`…/#a=k3f9a2b1`). Quien lo abre ve la aura y puede copiar la cadena para importarla. Si el servidor no responde, el enlace lleva la cadena dentro (`…/#s=!WA:2!…`).

Todo se lee en el navegador: los archivos que se abren no se suben a ningún sitio. Lo único que se envía es la cadena de la aura que alguien decide compartir, a la tabla `shares` de Supabase (solo se puede guardar y leer, no modificar ni borrar).

## Publicarla con GitHub Pages

1. Crea un repositorio público, por ejemplo `WeakAuras-Visor`.
2. Sube **todo el contenido de esta carpeta** a la raíz del repositorio (incluido el archivo vacío `.nojekyll`). Desde la web: *Add file → Upload files* y arrastra las carpetas `assets`, `data`, `js` y los archivos `index.html`, `README.md`, `.nojekyll`.
3. En el repositorio: *Settings → Pages → Build and deployment → Source: Deploy from a branch*, rama `main`, carpeta `/ (root)` → *Save*.
4. En uno o dos minutos la página estará en `https://TU_USUARIO.github.io/WeakAuras-Visor/`.

Para actualizarla basta con volver a subir los archivos cambiados.

## Archivos

| Archivo | Qué es |
|---|---|
| `index.html` | La página y el dibujado de las auras |
| `js/wa-codec.js` | Lector de `WeakAuras.lua` y de cadenas de importación (LibDeflate + LibSerialize / AceSerializer), y generador de cadenas para compartir |
| `js/wa-extract.js` | Convierte cada aura en lo que se dibuja: tamaños, anclajes, colores, textos de ejemplo para el código Lua, ramas de talentos |
| `data/spells-wotlk.json` | Tabla de hechizos de WotLK → nombre de icono, para las auras que usan el icono automático (por ID o por nombre en español) |
| `assets/wa-atlas.webp` / `.json` | Texturas que trae el propio addon WeakAuras (anillos, bordes, destellos, texturas de PowerAuras) |
| `assets/LICENSE-WeakAuras.txt` | Licencia de WeakAuras (GPL-2.0), de donde vienen esas texturas |

Los iconos de hechizos se cargan de `wow.zamimg.com` (el servidor de imágenes de Wowhead), así que la página no incluye ningún archivo del juego.

## Límites

- Es una vista aproximada: todas las auras se muestran como si estuvieran activas, el código Lua personalizado no se ejecuta (se ponen textos de ejemplo) y los marcos de unidad (ElvUI o Blizzard) están en posiciones típicas.
- Las texturas que un autor trae en su propia carpeta (por ejemplo `Interface\MiAddon\...`) no están disponibles y se ven como un cuadro con su nombre.
- Las cadenas muy antiguas, sin `!` al principio (WeakAuras 2 de 2017 o anterior), no se pueden leer.
- Si un paquete se ancla a auras de otro paquete del mismo autor, la página lo avisa y las coloca respecto a su grupo, como hace el juego.
- Los enlaces de paquetes grandes pueden ocupar decenas de miles de caracteres; si una app de chat los corta, comparte la cadena y que la peguen en la página.

Proyecto no oficial, sin relación con Blizzard Entertainment ni con el equipo de WeakAuras.
