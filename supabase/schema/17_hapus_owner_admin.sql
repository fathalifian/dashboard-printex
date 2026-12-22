-- Role Owner dan Admin dihapus. Role yang tersisa: Manager Branch, Customer Service, Designer, dan Operator.
-- Database yang sudah berjalan: jalankan seluruh isi file ini sekali di Supabase SQL Editor, sesudah 16_role_akun.sql.
-- Aman dijalankan ulang. Login, password, status aktif, dan order tidak berubah.
--   Owner -> Manager Branch (semua fitur)
--   Admin -> Customer Service (tanpa mesin, waktu kerja, dan akun pengguna; dapat diganti menjadi Designer di Pusat Admin)

DO $$ BEGIN
  IF to_regprocedure('public.printex_account_admin()') IS NULL THEN
    RAISE EXCEPTION 'Jalankan supabase/schema/16_role_akun.sql terlebih dahulu.';
  END IF;
END $$;

-- 1. Pindahkan akun lama, lalu batasi role yang diizinkan.
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
UPDATE public.profiles SET role=CASE role WHEN 'owner' THEN 'manager' ELSE 'customer_service' END,updated_at=now()
  WHERE role IN ('owner','admin');
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('manager','customer_service','designer','operator'));

-- 2. Pemeriksa hak akses yang dipakai RLS dan RPC.
-- Karyawan aktif, semua role.
CREATE OR REPLACE FUNCTION public.printex_staff() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND is_active AND role IN ('manager','customer_service','designer','operator'));
$$;
-- Pengelola order, foto, pengaturan produk, link stok, dan nomor CS: semua role selain Operator.
CREATE OR REPLACE FUNCTION public.printex_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND is_active AND role IN ('manager','customer_service','designer'));
$$;
-- Pengelola mesin dan waktu kerja.
CREATE OR REPLACE FUNCTION public.printex_production_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND is_active AND role IN ('manager'));
$$;
-- Pengelola akun pengguna.
CREATE OR REPLACE FUNCTION public.printex_account_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND is_active AND role IN ('manager'));
$$;

-- 3. Akun pengguna: dikelola Manager Branch.
CREATE OR REPLACE FUNCTION public.printex_list_users()
RETURNS TABLE(id uuid, email text, full_name text, role text, is_active boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.printex_account_admin() THEN
    RAISE EXCEPTION 'Hanya Manager Branch yang dapat mengelola akun' USING ERRCODE='42501';
  END IF;
  -- Akun yang penghapusannya belum selesai tetap tampil agar bisa dicoba hapus lagi.
  RETURN QUERY SELECT p.id,u.email::text,p.full_name,p.role,p.is_active
    FROM public.profiles p JOIN auth.users u ON u.id=p.id
    WHERE u.deleted_at IS NULL OR p.deletion_requested_at IS NOT NULL
    ORDER BY p.created_at,p.id;
END $$;

CREATE OR REPLACE FUNCTION public.printex_manage_user(p_id uuid, p_name text, p_role text, p_active boolean, p_delete boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target public.profiles;
BEGIN
  -- Serialisasi agar dua Manager Branch tidak saling menonaktifkan pada saat bersamaan.
  PERFORM pg_advisory_xact_lock(hashtextextended('printex-user-management',0));
  IF NOT public.printex_account_admin() THEN
    RAISE EXCEPTION 'Hanya Manager Branch yang dapat mengelola akun' USING ERRCODE='42501';
  END IF;
  SELECT * INTO target FROM public.profiles WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akun tidak ditemukan'; END IF;
  -- Pengubah selalu Manager Branch aktif dan tidak dapat menurunkan dirinya, jadi selalu tersisa satu Manager Branch.
  IF p_id=auth.uid() AND (p_delete OR p_active IS DISTINCT FROM true OR p_role IS DISTINCT FROM target.role) THEN
    RAISE EXCEPTION 'Tidak dapat menghapus, menonaktifkan, atau menurunkan role akun sendiri';
  END IF;
  IF p_delete THEN
    UPDATE public.profiles SET is_active=false,deletion_requested_at=now(),updated_at=now() WHERE id=p_id;
    RETURN;
  END IF;
  IF target.deletion_requested_at IS NOT NULL THEN
    RAISE EXCEPTION 'Penghapusan akun sedang diproses. Selesaikan penghapusan terlebih dahulu';
  END IF;
  IF nullif(trim(p_name),'') IS NULL OR length(p_name)>100 OR p_role IS NULL
     OR p_role NOT IN ('manager','customer_service','designer','operator') OR p_active IS NULL THEN
    RAISE EXCEPTION 'Nama, role, atau status akun tidak valid';
  END IF;
  IF EXISTS(SELECT 1 FROM auth.users WHERE id=p_id AND deleted_at IS NOT NULL) THEN RAISE EXCEPTION 'Akun sudah dihapus'; END IF;
  UPDATE public.profiles SET full_name=trim(p_name),role=p_role,is_active=p_active,updated_at=now() WHERE id=p_id;
END $$;

NOTIFY pgrst, 'reload schema';
