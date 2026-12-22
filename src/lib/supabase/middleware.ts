import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { supabaseConfig } from './config'
import { canAccessPage, homePath, normalizeRole } from '@/lib/access-control'

export async function updateSession(request: NextRequest) {
  const {url:projectUrl,key}=supabaseConfig()
  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient(
    projectUrl,
    key,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // IMPORTANT: Avoid writing any logic between createServerClient and
  // supabase.auth.getUser(). A simple mistake could make it very hard to debug
  // issues with users being randomly logged out.

  const {
    data: { user },
  } = await supabase.auth.getUser()

  const pathname = request.nextUrl.pathname
  // When Supabase falls back to the Site URL, the password email lands on / or /login with ?code=: finish it at /auth/confirm.
  const code = request.nextUrl.searchParams.get('code')
  if (code && (pathname === '/' || pathname === '/login')) {
    const url = request.nextUrl.clone()
    url.pathname = '/auth/confirm'
    url.search = `?code=${encodeURIComponent(code)}&next=/auth/kata-sandi-baru`
    return NextResponse.redirect(url)
  }
  // API handlers return their own JSON authentication/authorization responses.
  // Page ACLs must not redirect Operator summary requests to dashboard HTML.
  if (pathname.startsWith('/api/')) return supabaseResponse
  // /lacak adalah halaman publik untuk customer; datanya dibatasi oleh printex_track_orders.
  const publicPage = pathname === '/login' || pathname === '/auth' || pathname.startsWith('/auth/') || pathname === '/lacak'
  function redirectTo(path: string, error?: string) {
    const url = request.nextUrl.clone()
    url.pathname = path
    url.search = error ? `?error=${error}` : ''
    const response = NextResponse.redirect(url)
    supabaseResponse.cookies.getAll().forEach(cookie => response.cookies.set(cookie))
    return response
  }

  if (!publicPage) {
    if (!user) return redirectTo('/login')
    const { data: profile, error } = await supabase.from('profiles').select('role,is_active').eq('id', user.id).single()
    if (error || !profile?.is_active || !normalizeRole(profile.role)) return redirectTo('/login', 'access')
    if (!canAccessPage(profile.role, pathname)) return redirectTo(homePath(profile.role))
  }

  return supabaseResponse
}
