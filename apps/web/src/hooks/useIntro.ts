import { useEffect, useState } from "react";

let played = false;

/** True for the first visit of the map since the app was opened. Coming back from another page is not an occasion. */
export function useIntro(): boolean {
  const [intro] = useState(() => !played);
  useEffect(() => {
    played = true;
  }, []);
  return intro;
}
