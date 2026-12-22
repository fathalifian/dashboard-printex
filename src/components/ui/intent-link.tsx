'use client'

import Link from 'next/link'
import { useState, type ComponentProps } from 'react'

/**
 * For links repeated on every order. A normal Link loads its page as soon as it is visible, so a full board
 * sent hundreds of requests (each checking the login) for pages nobody opened. This one waits for hover, focus or touch.
 */
export default function IntentLink(props: Omit<ComponentProps<typeof Link>, 'prefetch' | 'onMouseEnter' | 'onFocus' | 'onTouchStart'>) {
  const [intent, setIntent] = useState(false)
  const show = () => setIntent(true)
  return <Link {...props} prefetch={intent ? null : false} onMouseEnter={show} onFocus={show} onTouchStart={show} />
}
