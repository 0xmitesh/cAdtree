# cAdtree vision

Robust rules: only the founder changes this file. The current path (priorities, milestones, what is next) lives in the claude.ai Project doc "cAdtree - Current state & next steps".

**cAdtree is a local-first, software-agnostic, Git-inspired history and experimentation system for CAD work. It runs fully in the browser.** Engineers keep using SolidWorks, AutoCAD and other tools, and they keep control of their files. cAdtree saves recoverable project revisions, lets them branch into design alternatives, compares and applies changes deliberately, and records *why* decisions were made. It's free for individual users.

North star: *the freedom to experiment, the ability to recover, and a trustworthy memory of how and why designs evolved.*

- **Primary users:** individual engineers, students, freelancers and small teams who don't have enterprise PDM.
- **First qualification target:** SolidWorks parts, assemblies and drawings on Windows, in Chrome or Edge.
- **Product stage:** exploration. Work on one feature or fix at a time. Keep the UI minimal and in the current theme, with no duplicate pages or navigation.

**Out of scope unless the founder explicitly reopens it:**
- parsing native SolidWorks or ANSYS files, geometry diffs or merges, or CAD automation;
- a CAD viewer or editor;
- automatic semantic merges of binary files;
- daemons, required desktop installs, mandatory cloud uploads, or new backend services and databases without a demonstrated need;
- AI certification of engineering correctness.

**Never claim:**
- that a hash change means geometry changed;
- that a note, citation or checksum proves an engineering claim;
- that collaboration, cloud storage or AI answering exists before it's built and tested.
