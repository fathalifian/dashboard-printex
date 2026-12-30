# SQL yang dijalankan manual di Supabase

Printex memakai **satu lokasi produksi: Salatiga** (tanpa cabang, tanpa Owner Pusat). Role akun: Manager Branch, Customer Service, Designer, Operator ([rincian](#role-akun)).

Jalankan di **Supabase → SQL Editor → New query**. Buka file di VS Code, tekan Ctrl+A lalu Ctrl+C, tempel di SQL Editor, lalu klik **Run**. Tunggu sampai muncul hasil sebelum lanjut ke langkah berikutnya.

| Langkah | File | Isi |
|---|---|---|
| 1 | [`1_RESET_STRUKTUR_DATABASE.sql`](1_RESET_STRUKTUR_DATABASE.sql) | **Menghapus seluruh struktur database lalu membangunnya ulang** dalam satu kali jalan. Akun (password tetap), waktu kerja, operator, mesin, link stok, dan nomor CS dipertahankan. **Semua order terhapus.** Bisa dijalankan dari kondisi apa pun (database cabang lama, database lama, atau reset yang sebelumnya terhenti) dan aman diulang. |
| 2 | [`2_DATA_UJI_7_HARI.sql`](2_DATA_UJI_7_HARI.sql) | Opsional: membuat data simulasi 7 hari terakhir. Boleh diulang kapan saja. |
| 3 | [`3_RESET_GO_LIVE.sql`](3_RESET_GO_LIVE.sql) | **Menghapus semua data SPK/order** beserta customer, riwayat, dan laporannya, misalnya sebelum dipakai sungguhan. Tidak dapat dibatalkan. Kode SPK mulai lagi dari 1. Akun, mesin, dan pengaturan tetap ada. |

Dari database cabang lama hanya akun dan pengaturan **Salatiga** yang dipertahankan; akun Owner Pusat dan akun cabang lain dihapus. Langkah 1 dibatalkan tanpa perubahan bila tidak ada akun **Manager Branch** (dulu Owner) aktif yang ikut dipertahankan, agar tidak ada yang terkunci di luar sistem. Setelah langkah 1 atau 2, semua pengguna perlu me-refresh halaman (F5).

## Pembaruan database yang sudah berjalan

Bila website diperbarui dengan file baru di [`../schema`](../schema), jalankan **hanya file baru itu** di SQL Editor (aman diulang, order tidak terhapus):

| File | Isi |
|---|---|
| [`../schema/14_riwayat_dan_lacak.sql`](../schema/14_riwayat_dan_lacak.sql) | Riwayat aktivitas order (siapa mengubah apa dan kapan), nomor WhatsApp untuk pelanggan di halaman Lacak, dan pembatasan pencarian Lacak lewat server. |
| [`../schema/15_waktu_tunggu_pengerjaan.sql`](../schema/15_waktu_tunggu_pengerjaan.sql) | Tombol **Mulai** di Proses Desain, Sublim, dan Press untuk waktu tunggu dan waktu pengerjaan. Waktu pengerjaan berhenti saat order digeser ke tahap berikutnya. |
| [`../schema/16_role_akun.sql`](../schema/16_role_akun.sql) | Role **Manager Branch**, **Customer Service**, dan **Designer**, serta batas akses Operator. |
| [`../schema/17_hapus_owner_admin.sql`](../schema/17_hapus_owner_admin.sql) | Menghapus role Owner dan Admin. Akun Owner otomatis menjadi **Manager Branch**, akun Admin menjadi **Customer Service**. Login dan password tetap. |
| [`../schema/18_judul_file_spk_otomatis.sql`](../schema/18_judul_file_spk_otomatis.sql) | Kode SPK otomatis berurutan dan tidak dapat diubah; **judul file** untuk pelacakan internal. Order lama tidak berubah. |
| [`../schema/19_alur_pra_produksi.sql`](../schema/19_alur_pra_produksi.sql) | Alur pra-produksi: **Proses Desain → Menunggu Pembayaran → Penerbitan SPK → Proses Sublim → Proses Press → Order Selesai**. Status desain (Order Masuk, Proses Desain, Review Customer, Revisi), **Tambah Design**, dan penerbitan SPK dengan kode yang sama. Tahap Order Masuk dihapus; order di dalamnya pindah ke Proses Desain. |
| [`../schema/20_hapus_tipe_customer.sql`](../schema/20_hapus_tipe_customer.sql) | Menghapus tipe customer (Prioritas/Biasa) dari order, laporan, dan riwayat aktivitas. Data lain tetap. |
| [`../schema/21_tombol_mulai.sql`](../schema/21_tombol_mulai.sql) | Perbaikan tombol **Mulai**: menekan dua kali tidak lagi error, mengganti mesin saat order berjalan membebaskan mesin lama, dan catatan tertinggal dari tahap sebelumnya tidak menahan mesin. Satu mesin tetap mengerjakan satu order. |
| [`../schema/22_mesin_saat_spk.sql`](../schema/22_mesin_saat_spk.sql) | **Mesin print** (Fedar 1, Fedar 2, DTF) dipilih saat **Terbitkan SPK** atau **Tambah Order**, sehingga order langsung masuk ke mesinnya saat digeser ke Proses Sublim. Order lama tidak berubah. |
| [`../schema/23_press_tiga_spk.sql`](../schema/23_press_tiga_spk.sql) | **Proses Press** dapat mengerjakan sampai **3 SPK bersamaan**. Mesin print tetap satu order pada satu waktu. Jam Press di dashboard dihitung satu kali saat beberapa SPK berjalan bersama. |

Jalankan berurutan. Bila file lain pernah dijalankan ulang, jalankan lagi file 16, 17, 18, 19, 20, 21, 22, lalu 23 sesudahnya karena semuanya memperbarui fungsi yang sama. File 23 selalu yang terakhir.

Selama file 23 belum dijalankan, Proses Press tetap mengerjakan satu SPK pada satu waktu.

Selama file 22 belum dijalankan, order tetap dapat dibuat, tetapi mesin yang dipilih di form tidak tersimpan dan ditanyakan lagi saat order digeser ke Proses Sublim.

Selama file 19 belum dijalankan, website tetap dapat dibaca dan order tetap dapat dipindahkan di tahap produksi, tetapi Tambah Design, Tambah Order, status desain, dan Penerbitan SPK ditolak dengan pemberitahuan.

## Alur order

1. **Belum punya desain**: **Tambah Design** (nama customer, estimasi selesai, foto). Order masuk ke Proses Desain dan langsung mendapat kode SPK.
2. Di **Board Desain** statusnya: Order Masuk, Proses Desain, Review Customer, Revisi, Selesai. Waktu pengerjaan berjalan pada Proses Desain dan Revisi, dan berhenti pada Review Customer. Selesai berarti order pindah ke Menunggu Pembayaran.
3. Setelah pembayaran diterima, geser kartu ke **Penerbitan SPK** (atau tekan **Terbitkan SPK**) dan isi data produksi beserta **mesin print**: Fedar 1 atau Fedar 2, sedangkan DTF terisi sendiri. Kode SPK tetap sama.
4. **Sudah punya desain**: **Tambah Order**. Order langsung masuk ke Penerbitan SPK.
5. Dari Penerbitan SPK order dilanjutkan ke Proses Sublim di mesin yang sudah dipilih, Proses Press, lalu Order Selesai.

## Role akun

| Fitur | Manager Branch | Customer Service | Designer | Operator |
|---|---|---|---|---|
| Board Produksi | Ya | Ya | Ya, ditambah Board Desain dengan foto: Order Masuk, Proses Desain, Review Customer, Revisi, Selesai (Menunggu Pembayaran) | Ya, pindah antara Penerbitan SPK, Sublim, Press, dan Order Selesai |
| Laporan Arsip | Ya | Ya | Ya | Ya |
| Detail order dan SPK (PDF) | Ya | Ya | Ya | Hanya melihat, tanpa riwayat aktivitas |
| Dashboard, Laporan Proses, Tambah Design, Tambah Order, Penerbitan SPK, edit/hapus order | Ya | Ya | Ya | Tidak |
| Pengaturan produk, link stok | Ya | Ya | Ya | Tidak |
| Mesin produksi, waktu kerja | Ya | Tidak | Tidak | Tidak |
| Akun pengguna | Ya | Tidak | Tidak | Tidak |
| Akun saya | Ya | Ya | Ya | Ya |
| WhatsApp CS | Ya | Ya | Ya | Hanya melihat |

Batas ini diperiksa di menu, di server, dan di database. Operator tetap dapat membaca data order di database karena board membutuhkannya.

Membuat akun: masuk sebagai Manager Branch → **Pusat Admin → Akun pengguna → Tambah Pengguna**, isi nama, email, password awal, dan role. Pakai alamat email yang benar-benar dimiliki perusahaan: siapa pun yang memegang kotak masuknya dapat mengganti password lewat **Lupa kata sandi**.

## Lupa kata sandi (sekali atur di Supabase)

1. **Authentication → URL Configuration → Redirect URLs**: tambahkan `https://dashboard-printex.vercel.app/auth/confirm` (dan `http://localhost:3000/auth/confirm` untuk uji lokal).
2. Pastikan **Site URL** berisi alamat website.
3. Disarankan: **Authentication → Emails → SMTP Settings** memakai SMTP sendiri. Pengirim email bawaan Supabase hanya untuk uji coba dan dibatasi beberapa email per jam.
4. Opsional, agar link dapat dibuka dari perangkat lain: di template email **Reset Password** ganti link menjadi `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/auth/kata-sandi-baru`.

## Project Supabase baru (kosong)

1. Jalankan [`1_RESET_STRUKTUR_DATABASE.sql`](1_RESET_STRUKTUR_DATABASE.sql) (atau [`../SETUP.sql`](../SETUP.sql)).
2. Buat akun Manager Branch di Authentication → Users, lalu jalankan [`../ACTIVATE_ADMIN.sql`](../ACTIVATE_ADMIN.sql).

## Sumber file

`1_RESET_STRUKTUR_DATABASE.sql` dan `../SETUP.sql` disusun otomatis oleh `npm run db:setup` dari [`../reset/backup.sql`](../reset/backup.sql), [`../schema`](../schema), dan [`../reset/restore.sql`](../reset/restore.sql). Jangan diedit langsung; `npm run check` memastikan keduanya selalu sesuai sumbernya.
