# DIVERDECK

*Second Brain Dashboard* · by Anggapracoy

Plugin Obsidian untuk menjalankan second brain dari dashboard yang bisa diedit: catatan harian, log, proyek, tugas, dan rekap mingguan sampai tahunan. Semua data tetap berupa catatan Markdown biasa, dan isinya ditampilkan dengan fitur asli Obsidian (Bases, embed, properti, pencarian).

Alurnya disusun dari artikel dan tangkapan layar Construct By Dee. Plugin ini dibuat terpisah dan tidak berhubungan dengan produknya.

## Instalasi

1. Ekstrak `second-brain-dashboard-0.3.3.zip` ke `<vault>/.obsidian/plugins/`.
2. Buka **Settings → Community plugins**, lalu aktifkan **DIVERDECK**.
3. Untuk menaruh semuanya di satu folder, isi **Folder utama** di pengaturan plugin. Kosongkan untuk memakai folder utama vault.
4. Klik ikon dashboard di ribbon, lalu klik **Siapkan**.

Penyiapan membuat folder, template, tiga base, tujuh area, dan 14 dashboard. Berkas yang sudah ada tidak diubah. Aktifkan **Tambahkan data contoh** untuk melihat dashboard yang terisi; contohnya bisa dihapus lewat pengaturan plugin.

Bahasa bawaan plugin adalah Inggris. Ganti ke Bahasa Indonesia lewat **Settings → DIVERDECK → Language**.

Butuh Obsidian 1.9.10 atau lebih baru, dengan plugin inti Bases aktif. Coba dulu di vault percobaan atau setelah mencadangkan vault.

## Alur kerja

1. **Pagi:** buka **Hari ini**, tulis fokus, isi metrik.
2. **Sepanjang hari:** tambah log. Tautkan ke proyek, hub, atau orang, supaya log yang sama muncul juga di sana.
3. **Saat bekerja:** buat sesi kerja atau rapat dari proyeknya. Tugas dan pertanyaan yang ditulis di dalamnya ikut tampil di proyek.
4. **Akhir minggu, bulan, kuartal, tahun:** buka rekapnya, lihat metrik dan ringkasan tiap hari, lalu tulis refleksi.

Susunannya: **Area → Hub → Proyek → Sesi, Tugas, Catatan**. Hubungannya disimpan di properti `up`.

| Properti | Isi |
| --- | --- |
| `type` | `area`, `hub`, `project`, `work-session`, `meeting`, `task`, `note`, `person`, `source` |
| `up` | Tautan ke induknya |
| `related` | Tautan lain yang berkaitan |
| `summary` | Satu atau dua kalimat, dipakai di semua daftar |
| `status` | Proyek: `planned`, `active`, `on-hold`, `done`. Tugas: `open`, `in-progress`, `waiting`, `done` |
| `due` | Tenggat, `YYYY-MM-DD` |

Log di catatan harian:

```markdown
- 07:15
	- [.] #area/kesehatan #log/run [[Project - Half marathon]] [[Lari (Hub)]]
		- 8 km saat hujan
```

Tugas kecil dan pertanyaan bisa ditulis di catatan mana pun. Tugas besar dibuat sebagai catatan sendiri.

```markdown
- [ ] #task Pesan hotel [[Project - Half marathon]] 📅 2027-01-10
- [ ] #question Apakah empat kali seminggu terlalu banyak? [[Project - Half marathon]]
```

Untuk menampilkan tugas atau log di dalam sebuah catatan, tulis blok ini (isi `tasks` atau `logs`):

````markdown
```second-brain
tasks
```
````

## Vault Super Obsidian

Jika vault punya `01 Sparks`, `02 Categories`, dan `03 Subjects`, penyiapan menawarkan **Ikuti sistem Super Obsidian**. Bisa juga dipilih lewat **Sistem catatan** di pengaturan plugin. Dalam mode ini plugin mengikuti `✱ Schema.md`:

- Halaman **HEADQUARTERS** (item pertama di sidebar) merangkum jurnal (hari ini, minggu ini, bulan ini), pengetahuan (Subjects, Projects, Atomic, Sources), dan sistem. Blok Hari Ini, Active, dan Categories dibaca langsung dari `⁕HEADQUARTERS.md`.
- Untuk memperbarui dashboard yang sudah ada, jalankan perintah **Rebuild the standard dashboards**. Dashboard lama dipindah ke folder `Backup` di `04 x/Dashboards`, jadi perubahanmu tidak hilang.
- Hanya menambahkan dashboard di `04 x/Dashboards`. Folder, template, dan catatan yang ada tidak diubah.
- Jenis catatan dibaca dari `Category`. Halaman di `03 Subjects` menjadi puncak susunan, dan `Subjects` menjadi induknya.
- Log dibaca dari baris `- [ ] 13:55 [[29-06-2026]] | [[Nama Note]]` dan dari poin di bawah `## Log Page` catatan harian. Log baru ditulis dengan format yang sama di bawah `## Log Page`.
- Tugas dan proyek hidup di vault: checkbox `#task`, checkbox di bawah `## Tasks`, atau catatan dengan `type: task`. Checkbox log tidak dihitung sebagai tugas.
- Catatan baru masuk ke `01 Sparks` dengan Category, Subjects, callout Log Page, dan `## Related Notes`.
- Catatan harian dan mingguan dibuat lewat Templater bila templatenya memakai kode Templater.

## Mengedit dashboard

- Klik ikon pensil di kanan atas untuk masuk mode edit.
- Seret pegangan di kiri judul untuk memindahkan, dan sudut kanan bawah untuk mengubah ukuran.
- Menu `…` pada widget: edit, duplikat, pindah, hapus.
- **Batalkan** mengembalikan sampai 50 perubahan terakhir selama tab terbuka.
- Isi sidebar juga widget, jadi menunya bisa diganti.

| Kelompok | Widget |
| --- | --- |
| Alur kerja | Kepala jurnal, Bagian jurnal, Tambah log, Log, Tugas, Proyek, Area/hub/proyek, Papan kanban, Rekap, Metrik, Pada hari ini, Sidebar |
| Fitur asli Obsidian | Base, Catatan atau berkas, Teks, Hasil pencarian, Bookmark |
| Lainnya | Sapaan, Tangkap cepat, Pintasan, Kalender, Ringkasan folder, Catatan terbaru, Statistik vault |

Metrik bisa diganti di pengaturan plugin, satu per baris: `properti | nama | terendah | tertinggi | satuan`.

## Claude Code

Jika opsi **Claude Code** aktif saat penyiapan, vault mendapat `CLAUDE.md` dan lima skill: `log`, `work-session`, `meeting`, `process-source`, dan `review`. Skill itu memakai format yang sama dengan dashboard.

## Berkas dashboard

Dashboard disimpan sebagai JSON di berkas `.brain`, jadi bisa diedit dengan editor teks atau Claude Code. Jika memakai Obsidian Sync, aktifkan **Sync all other types** supaya berkas ini ikut tersinkron.

## Pengembangan

```bash
npm install
npm run dev     # build ulang otomatis
npm run build   # cek tipe dan build
```

Beberapa bagian memakai API internal Obsidian yang bisa berubah: bookmark, format catatan harian, daftar perintah, dan hasil pencarian.

### Dashboard spaces

Dashboards with a Sidebar widget show five destinations above the grid. Headquarters opens Home.brain for the vault overview. Today opens Today.brain for capture and execution. New setups start on Today when available. Change **Home dashboard** in settings to choose the ribbon and startup destination. Existing valid choices stay in place.

Work, Knowledge and Personal are temporary views of the current dashboard. They keep its sidebar. Editing the layout takes you back to the underlying dashboard. No setup rerun, migration or additional dashboard files are needed.

- **Work** shows open projects, meetings and original tasks, including those linked from daily notes. Waiting tasks stay in Waiting even when overdue.
- **Knowledge** includes subjects and hubs, atomic notes, sources and inbox items. A blank filter includes all topics.
- **Personal** shows matching life areas, projects and training or habit notes, alongside the full daily and journal history. A Super Obsidian subject alone does not imply a life area.

In plugin settings, enter comma-separated words or phrases for each space, then reopen the dashboard. For example, adding the same project name to Work and Personal shows it in both. Filters match paths, types, categories, subject links, up, related and tags, ignoring case and punctuation. Children inherit matches through the existing parent graph. Empty Work or Personal filters select no projects. The filters are navigation aids, not access controls.

### Life areas

A life area is an ongoing responsibility, such as Health or Career. Each one is a note with `type: area` and `area-role: life-area`. Its `area-subjects` list names the Subjects it looks after, and `area-notes` can name notes directly when no Subject fits. Everything filed under those Subjects through `Subjects` or `up` belongs to the area. Older notes need no new property.

- Put a `second-brain` block containing `area` in the note to list active projects, open tasks, logs and notes from those Subjects. Tasks keep their source and can be checked off in place.
- If a name in `area-subjects` opens a plain note while a Subject of the same name sits in another folder, the block says so and shows the link to write instead, with the Subject's folder.
- One Subject may belong to several areas. Notes that fit no area stay unassigned.
- `area-rating` names the weekly property the area is rated with, such as `rate-health`. The block shows the mean of the latest rated weeks, and the weekly wheel links each rating to its area note.
- `area-color` gives an area one of Obsidian's colours (red, orange, yellow, green, cyan, blue, purple, pink). Without it, the area takes one by `area-order`. The colour tints its row in Personal, its Headquarters shortcut, its block and its weekly rating.
- `area-order` sets the order in Personal. Personal always lists every life area, whatever its filter.
- With Super Obsidian, Headquarters shows a Life areas row for notes named `Life Area - <Name>` in `01 Sparks`. Run **Rebuild the standard dashboards** to add it.

### Look

Dashboards draw widgets as soft cards with a coloured top edge, and use their own clean sans-serif, the system font of each device, whatever the theme. Turn on **Use the theme's font** in settings to follow your theme's font instead. Colours come from Obsidian's own palette, so light and dark mode both work.

### Shortcuts and task tabs

- A Shortcuts widget can be **Compact**: one row of small buttons, like a toolbar. With Super Obsidian, Headquarters opens with a compact New row (note types and templates), then Subjects, life areas and tasks.
- A Tasks widget can show **Tabs**: Today (with overdue), Tomorrow, This week and All, each with its count. The tab you pick stays while the dashboard refreshes.

### Banner

The Greeting widget becomes a banner when it has a **Banner image**: the picture fills the card and the greeting and date sit on it in white, over a soft shade. **Banner title** adds small capitals above the greeting, and **Image focus** picks which part of the picture shows (0 the top, 100 the bottom). With Super Obsidian, Headquarters uses `04 x/Attachment/Banner Mono.jpg` with the title Headquarters when the vault has that image.

### Write in a section

The **Write in a section** widget shows one heading of the daily (or weekly, monthly, yearly) note and adds what you type to the end of it, one bullet per line, without opening the note. Press Add or Ctrl/Cmd+Enter. Only the new lines are written: blank lines, callouts and code blocks in the note stay as they were, and an empty last bullet is filled in. With Super Obsidian, Today has one for **Daily Note**.
