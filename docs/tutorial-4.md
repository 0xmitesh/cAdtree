# Tutorial 4: Explore design alternatives

The text and picture list live in `src/tutorials/explore-design-alternatives.ts`. That file is the source of truth; this page is an overview.

The tutorial is read-only. Its controls only browse tutorial content.

## Steps

1. **Try another direction** - A design case lets you try an idea without changing Main. (1 picture: drawn diagram)
2. **Start from a saved version** - In History, select the version to start from. (2 pictures: real app capture)
3. **Name the case** - Give the case a name. Why is optional. (1 picture: real app capture)
4. **Each case has its own folder** - Main uses working/main. A case uses working/ followed by its name. (2 pictures: drawn diagram, real app capture)
5. **Switch cases** - Pick a case in the Explorer. The page header shows the case you are in. (3 pictures: real app capture)
6. **Histories stay separate** - Versions you save in a case do not change Main. (3 pictures: drawn diagram, real app capture)

## Pictures

Pictures are in `public/tutorials/`. Real app captures use synthetic sample files on disposable in-memory folders; they are not valid CAD documents.

- Regenerate the app captures: `npm run build`, then `node tests/tutorial-capture.cjs`.
- Check every pane at desktop and phone widths: `node tests/tutorial-check.cjs`.
- Drawn pictures and diagrams are edited by hand.
