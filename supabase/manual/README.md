# SQL yang dijalankan manual di Supabase

Printex memakai **satu lokasi produksi: Salatiga** (tanpa cabang, tanpa Owner Pusat). Peran akun: Owner, Admin, Operator.

Jalankan di **Supabase → SQL Editor → New query**. Buka file di VS Code, tekan Ctrl+A lalu Ctrl+C, tempel di SQL Editor, lalu klik **Run**. Tunggu sampai muncul hasil sebelum lanjut ke langkah berikutnya.

| Langkah | File | Isi |
|---|---|---|
| 1 | [`1_RESET_STRUKTUR_DATABASE.sql`](1_RESET_STRUKTUR_DATABASE.sql) | **Menghapus seluruh struktur database lalu membangunnya ulang** dalam satu kali jalan. Akun (password tetap), waktu kerja, operator, mesin, link stok, dan nomor CS dipertahankan. **Semua order terhapus.** Bisa dijalankan dari kondisi apa pun (database cabang lama, database lama, atau reset yang sebelumnya terhenti) dan aman diulang. |
| 2 | [`2_DATA_UJI_7_HARI.sql`](2_DATA_UJI_7_HARI.sql) | Opsional: membuat data simulasi 7 hari terakhir. Boleh diulang kapan saja. |
| 3 | [`3_RESET_GO_LIVE.sql`](3_RESET_GO_LIVE.sql) | Nanti, sekali, sebelum dipakai sungguhan: mengosongkan semua order. Akun dan pengaturan tetap ada. |

Dari database cabang lama hanya akun dan pengaturan **Salatiga** yang dipertahankan; akun Owner Pusat dan akun cabang lain dihapus. Langkah 1 dibatalkan tanpa perubahan bila tidak ada akun **Owner** aktif yang ikut dipertahankan, agar tidak ada yang terkunci di luar sistem. Setelah langkah 1 atau 2, semua pengguna perlu me-refresh halaman (F5).

## Pembaruan database yang sudah berjalan

Bila website diperbarui dengan file baru di [`../schema`](../schema), jalankan **hanya file baru itu** di SQL Editor (aman diulang, order tidak terhapus):

| File | Isi |
|---|---|
| [`../schema/14_riwayat_dan_lacak.sql`](../schema/14_riwayat_dan_lacak.sql) | Riwayat aktivitas order (siapa mengubah apa dan kapan), nomor WhatsApp untuk pelanggan di halaman Lacak, dan pembatasan pencarian Lacak lewat server. |
| [`../schema/15_waktu_tunggu_pengerjaan.sql`](../schema/15_waktu_tunggu_pengerjaan.sql) | Tombol **Mulai** di Proses Desain, Sublim, dan Press untuk waktu tunggu dan waktu pengerjaan. Waktu pengerjaan berhenti saat order digeser ke tahap berikutnya. |

## Lupa kata sandi (sekali atur di Supabase)

1. **Authentication → URL Configuration → Redirect URLs**: tambahkan `https://dashboard-printex.vercel.app/auth/confirm` (dan `http://localhost:3000/auth/confirm` untuk uji lokal).
2. Pastikan **Site URL** berisi alamat website.
3. Disarankan: **Authentication → Emails → SMTP Settings** memakai SMTP sendiri. Pengirim email bawaan Supabase hanya untuk uji coba dan dibatasi beberapa email per jam.
4. Opsional, agar link dapat dibuka dari perangkat lain: di template email **Reset Password** ganti link menjadi `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/auth/kata-sandi-baru`.

## Project Supabase baru (kosong)

1. Jalankan [`1_RESET_STRUKTUR_DATABASE.sql`](1_RESET_STRUKTUR_DATABASE.sql) (atau [`../SETUP.sql`](../SETUP.sql)).
2. Buat akun Owner di Authentication → Users, lalu jalankan [`../ACTIVATE_ADMIN.sql`](../ACTIVATE_ADMIN.sql).

## Sumber file

`1_RESET_STRUKTUR_DATABASE.sql` dan `../SETUP.sql` disusun otomatis oleh `npm run db:setup` dari [`../reset/backup.sql`](../reset/backup.sql), [`../schema`](../schema), dan [`../reset/restore.sql`](../reset/restore.sql). Jangan diedit langsung; `npm run check` memastikan keduanya selalu sesuai sumbernya.
