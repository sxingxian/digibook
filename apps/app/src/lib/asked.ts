/** The link someone opened while signed out (a club, an author's book), kept through signing in, in this tab. */
const KEY = 'db-asked';
export const keep = (path: string | null) => (path ? sessionStorage.setItem(KEY, path + location.hash) : sessionStorage.removeItem(KEY));
export const asked = () => sessionStorage.getItem(KEY);
