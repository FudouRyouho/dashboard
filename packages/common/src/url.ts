// Adapted from Homarr (Apache-2.0) and modified. See THIRD-PARTY-NOTICES.md at the repository root.
export const removeTrailingSlash = (path: string) => {
  let end = path.length;
  while (end > 0 && path.charAt(end - 1) === '/') {
    end--;
  }
  return path.slice(0, end);
};
