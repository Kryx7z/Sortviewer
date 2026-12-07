# Changelog

## 1.1.0

First public release.

- Works for **all users** (the previous single-user restriction is gone).
- The script is now loaded **only in the Files app** instead of on every page.
- The order is read from the full sorted list kept by the Files app, so it works in folders of any size (tested with 657 items) and no longer depends on which rows are rendered.
- Files are matched by file id, falling back to the exact name. Previous builds lowercased and URL-decoded names, which could mismatch names such as `%41.jpg` or two files differing only by case.
- If the order cannot be determined the native viewer order is kept and a single warning pointing to `__sortviewerDiag()` is printed to the console.
- `__sortviewerDiag()` prints a report meant for bug reports.
- Rewritten, documented and covered by automated tests.
- Compatibility declared as Nextcloud 35 only (tested on 35.0.3).

If you used a pre-release that was limited to one user, you can remove the leftover setting:
`sudo -u www-data php occ config:app:delete sortviewer allowed_user`
