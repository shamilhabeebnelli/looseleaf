# looseleaf

A collaborative text editor whose core is a YATA sequence CRDT.

Two people type in the same document at the same time. looseleaf decides what the text becomes, the
same way on every replica, without a server arbitrating: every character carries an id and the ids of
the characters it was typed between, so a merge is a deterministic placement, not a last-write-wins
guess.

Work in progress. The core is in `src/document.js`; the tests are the point of the project.
