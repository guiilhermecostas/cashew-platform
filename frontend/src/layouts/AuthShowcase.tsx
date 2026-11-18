import './auth-photo.css';
import photo640 from '../assets/images/auth/auth-photo-640.jpg';
import photo960 from '../assets/images/auth/auth-photo-960.jpg';
import photo1440 from '../assets/images/auth/auth-photo-1440.jpg';

/**
 * The left panel of the sign-in and sign-up screens: one photograph, nothing else. It is decorative (empty `alt`, and the panel is hidden from assistive
 * technology by AuthLayout), so it carries no text to translate and no claim to keep true. Three sizes (hashed, cached for a year by the server) let the
 * browser fetch only what the panel needs; the panel is not displayed on narrow screens, and `loading="lazy"` keeps the browser from downloading the photo
 * there at all. Photo: Nanda Mendes, Pexels (free licence, no attribution required).
 */
export function AuthShowcase() {
  return (
    <img
      className="auth-photo"
      src={photo960}
      srcSet={`${photo640} 640w, ${photo960} 960w, ${photo1440} 1440w`}
      sizes="(min-width: 1900px) 960px, 50vw"
      width={960}
      height={1440}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
    />
  );
}
