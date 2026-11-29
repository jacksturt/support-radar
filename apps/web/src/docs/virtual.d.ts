declare module "virtual:docs" {
  export type CodeRef = { label: string; relPath: string; line: number | null; needle: string };
  export type DocPage = {
    slug: string;
    title: string;
    summary: string;
    order: number;
    minutes: number;
    searchable: boolean;
    markdown: string;
    refs: CodeRef[];
    headings: { depth: 2 | 3; text: string; id: string }[];
  };
  export const docs: DocPage[];
  export const meta: { sha: string; repoUrl: string; codeRoot: string; dev: boolean };
}
