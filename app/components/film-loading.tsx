import { useEffect, useState } from "react";
import { useI18n } from "../lib/i18n-context";
import { Hoffy } from "./hoffy";

/** After this long, say that it is the server and not the viewer. */
const SLOW_MS = 12_000;

/** Hoffy with a bucket of popcorn, while the film is on its way. It moves in CSS (app/hoffy.css). */
export function FilmLoading({ room = false }: { /** Over the 3D living room rather than on the picture. */ room?: boolean }) {
  const { t } = useI18n();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className={`film-loading${room ? " film-loading-room" : ""}`} role="status">
      <div className="film-loading-art" aria-hidden="true">
        <Hoffy id="hoffy-film" face="excited" pose="hold" motion="idle" size="100%" />
        <svg className="film-popcorn" viewBox="0 0 120 150">
          <g className="film-pops" fill="#fff6d6" stroke="#e9c46a" strokeWidth="2">
            {[24, 46, 62, 80, 98].map((x) => (
              <path key={x} d={`M${x - 8} 62a7 7 0 0 1 3-12 8 8 0 0 1 13 1 7 7 0 0 1 1 12 8 8 0 0 1-17-1Z`} />
            ))}
          </g>
          <path d="M12 62h96l-12 82H24Z" fill="#fff" />
          <path d="M12 62h19l4 82H24ZM50 62h20l-3 82H53ZM89 62h19l-12 82H85Z" fill="#e5484d" />
          <path d="M8 56h104v10H8Z" fill="#ffd9d9" />
        </svg>
      </div>
      <strong>{t("voice.tiles.loadingFilm")}</strong>
      {slow && <small>{t("voice.tiles.loadingFilmSlow")}</small>}
    </div>
  );
}
