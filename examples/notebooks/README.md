# Example notebooks

Notebooks to open in the Developer workspace (Import from repo, or the
samples), or in Jupyter.

- **data-notebook-tour.ipynb**: the notebook the Developer workspace's SQL
  cells, charts, lakehouse access, Streamlit cells and workflow parameters
  were tested with. It is also the first sample in the app, read from this
  file. Its kernel run is `tests/unit/notebookTour.test.ts` (set
  `NOTEBOOK_KERNEL_IMAGE` to the kernel image to run it).

A notebook's own cell kinds (its Libraries cell, its SQL cells) are ordinary
code cells to Jupyter, marked in their metadata, so the file runs there as
Python wherever the `agentswarms` helper can be imported.
