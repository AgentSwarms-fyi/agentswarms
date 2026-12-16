# How every interactive kernel in this image starts. Read from IPython's
# system configuration directory (/usr/local/etc/ipython), so it applies
# whatever the session's home directory holds.
c = get_config()  # noqa: F821 — IPython provides it to a config file

# Frames as table data the page draws (agentswarms_display.py).
c.InteractiveShellApp.extensions = ["agentswarms_display"]

# Figures from matplotlib (and seaborn, which draws with it) at twice the pixel
# density, sized to half: sharp on a high-density screen, the right size on any.
c.InlineBackend.figure_formats = {"retina"}
