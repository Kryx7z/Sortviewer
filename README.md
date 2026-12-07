<h1 align="center">Sortviewer</h1>

<p align="center"><img src="img/banner.png" alt="Sortviewer logo and wordmark" width="640"></p>

Sortviewer makes the **previous** and **next** buttons in the Nextcloud media viewer follow the sort order shown in the **Files** app.

- Supports the order currently shown in Files, including name, modification date, and size, in ascending or descending order.
- Works when a photo or video is opened from Files.
- Does not modify files or metadata, has no settings, and makes no network requests.
- If it cannot determine the Files order, the viewer keeps its normal order.

## Compatibility

Compatibility is declared only for Nextcloud 35. Version 1.1.0 was verified on a live Nextcloud 35.0.3 (Hub 26 Summer) instance. Sortviewer relies on internal Nextcloud components rather than a public API, so a future Nextcloud release may break it.

## Installation

You need a custom apps folder configured in `config.php` (`apps_paths`, usually `custom_apps`) and writable by the web server user. The example below uses `/var/www/nextcloud` and `www-data`; adjust them for your server.

```bash
cd /var/www/nextcloud/custom_apps
sudo -u www-data wget https://github.com/Kryx7z/Sortviewer/archive/refs/heads/main.zip -O Sortviewer.zip
sudo -u www-data unzip Sortviewer.zip
sudo -u www-data mv Sortviewer-main sortviewer
sudo -u www-data rm Sortviewer.zip
sudo -u www-data php /var/www/nextcloud/occ app:enable sortviewer
```

After enabling the app, reload Files with Ctrl+F5.

## How to use it

1. Open a folder in the Nextcloud **Files** app.
2. Open a photo or video from that folder.
3. Use the viewer's **previous** and **next** controls. They follow the order shown in Files.
4. Change the sort column or direction in Files and open media again to use the new order.

The app has no settings to configure. Opening media from other apps, such as Photos or Talk, is not affected.

## Update

Updates are manual. Disable the app, move the current folder out of the way, download and unpack the latest repository ZIP using the installation steps above, then enable the app again:

```bash
sudo -u www-data php /var/www/nextcloud/occ app:disable sortviewer
sudo mv /var/www/nextcloud/custom_apps/sortviewer /var/www/nextcloud/custom_apps/sortviewer.bak
# Download and unpack the latest repository ZIP as shown above.
sudo -u www-data php /var/www/nextcloud/occ app:enable sortviewer
```

Delete the `.bak` folder after confirming the new copy works.

## Uninstall

```bash
sudo -u www-data php /var/www/nextcloud/occ app:disable sortviewer
sudo rm -r /var/www/nextcloud/custom_apps/sortviewer
```

## Troubleshooting

If the viewer does not follow the Files order:

1. Open the Files app, press F12, and select the **Console** tab.
2. Run `__sortviewerDiag()` with a folder open.
3. [Open an issue](https://github.com/Kryx7z/Sortviewer/issues) and include the output and your Nextcloud version.

To enable debug logging, run `localStorage.sortviewerDebug = '1'` in the console and reload. To turn it off, run `localStorage.removeItem('sortviewerDebug')`.

If the Files list is filtered or does not contain every file the viewer would show, Sortviewer keeps the viewer's normal order.

## Development

```bash
npm test
```

The tests use Node.js 22 and have no external dependencies.

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE).

## AI assistance disclosure

Artificial intelligence was used in this project under human supervision. Approximately 95% of the code was written with AI assistance, and approximately 5% was written by a human. A human supervised the AI work and corrected basic errors.