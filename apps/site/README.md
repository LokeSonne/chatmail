# Coast landing page

A static, single-file landing page for Coast, using the look from the Coast brand exploration: the Foam, Lagoon, Deep, Dusk, Sun and Ink palette, Bricolage Grotesque and Inter, the layered wave pattern and the wave disc mark. It has a dark variant through `prefers-color-scheme` and works at phone width.

Open `index.html` in a browser; there is no build step for viewing.

The wave shapes are generated. Edit `tools/template.html`, then regenerate the page:

```bash
node apps/site/tools/waves.mjs apps/site/tools/template.html apps/site/index.html
```

`[Download link]` is a placeholder until there is a release to link to.
