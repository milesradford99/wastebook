// The shapes that cross between the main process and the page. Plain values
// only, and no imports: the page reads this file, and must not reach the
// database code even for its types.

export type PageRow = {
  id: string;
  depth: number; // 0 = top level
  text: string;
  createdAt: number; // Unix ms
};
