import type { MetadataRoute } from "next";

/** PWA manifest (DEC-001). Icons are placeholders until brand assets arrive. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "طبیاد",
    short_name: "طبیاد",
    description: "آموزش پزشکی و دستیار بالینی",
    lang: "fa",
    dir: "rtl",
    start_url: "/",
    display: "standalone",
    background_color: "#f7f8fa",
    theme_color: "#0043c6",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };
}
