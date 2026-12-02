# PS Vita Theme Studio

A small offline app for making custom themes for the PS Vita, plus the startup picture for the
Custom Boot Splash plugin. It runs in your browser; nothing is uploaded anywhere.

## What it does

- **Home pages** (up to 10): wallpaper with a crop window, wave color, text color and shadow
- **Lock screen**: wallpaper, clock color and position, notification box colors
- **Icons** for the Vita's 19 built-in apps (Settings, Music, Browser…)
- **Top bar**: colors, notification bubble pictures, page dots
- **Music**: home screen music (ATRAC9 `.at9`), with mp3/wav/m4a conversion if `at9tool.exe` is installed
- **Previews** shown in Settings, made automatically from your theme
- **Open existing themes** to edit them; untouched pictures and music are kept byte for byte
- **Boot picture**: makes `boot_splash.bin` (960 × 544) for the Custom Boot Splash plugin

## Requirements

- Windows with a current Chrome or Edge
- For music conversion: Python 3 and ffmpeg on the PATH, and `at9tool.exe` (see below)

## How to use

1. Double-click **`Start Vita Theme Studio.bat`**. It starts a small local helper and opens the app.
   (You can also open `Vita Theme Studio.html` directly; everything works except music conversion.)
2. Start a new theme, or open an existing theme folder (the one that contains `theme.xml`).
3. Edit, then **Save theme**: download a `.zip`, or write the folder straight to a drive.

### Installing a theme on the Vita

HENkaku must be running (h-encore² or HENlo on 3.65–3.74).

1. Copy the theme folder to `ux0:customtheme/`, so `theme.xml` is at `ux0:customtheme/<name>/theme.xml`.
   With VitaShell's USB mode, make sure its USB device setting points at the card that is `ux0:`
   (this matters if you use an SD2Vita).
2. Install it with **Custom Themes Manager**.
3. Choose it in **Settings → Themes & Backgrounds**.

## Music conversion

The Vita only plays ATRAC9 theme music, and there is no free ATRAC9 encoder. Conversion uses Sony's
`at9tool.exe`, which is **not included** in this project.

One source is the release of [ATRACTool-Reloaded](https://github.com/XyLe-GBP/ATRACTool-Reloaded),
which ships it as `res/psv_at9tool.exe`. Copy that file to `bin/at9tool.exe` and restart the app.
Sony's tools are redistributed there without Sony's permission; whether to use them is your call.

Music is converted to 48 kHz stereo, 144 kbps, looping, matching existing Vita themes.
`.at9` files are always accepted as they are.

## Boot picture

1. Click **Boot picture**, choose and crop an image, save `boot_splash.bin` (exactly 2,088,960 bytes).
2. Install **Custom Boot Splash by Princess of Sleeping** from AutoPlugin II.
3. Copy the file to `ur0:tai/boot_splash.bin`.
4. In `ur0:tai/boot_config.txt`, add `- load ur0:tai/custom_boot_splash.skprx` just above
   `load os0:kd/clockgen.skprx`.

The plugin needs **Ensō**, so firmware 3.60 or 3.65. It does not work on 3.73 with h-encore/HENlo.

## For developers

- Source is in `src/` (`core.js` = theme format, PNG, zip, boot splash; `app.js` = interface).
- `node build.js` packs `src/` into the single file `Vita Theme Studio.html`.
- `node test/core.test.js "<folder with themes>"` checks reading and writing against real themes.
- `studio.py` is the local helper: it serves the app on 127.0.0.1 only, requires a per-run token,
  and converts music with ffmpeg + at9tool.

## Credits

- Theme format learned from existing community themes
- [Custom Boot Splash](https://github.com/Princess-of-Sleeping/PSP2-CustomBootSplash) by Princess of Sleeping
- [ATRACTool-Reloaded](https://github.com/XyLe-GBP/ATRACTool-Reloaded) by XyLe-GBP (source of `at9tool.exe`)
