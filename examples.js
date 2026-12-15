/* Original demonstration inputs, authored for this prototype. Not bootable BSPs. */
(function (root) {
  const baseline = `# Original BootGraph demonstration input; not a complete boot image.
# QNX 8.0 mkifs syntax. Commands are inspected, never executed here.
[virtual=x86_64,bios] .bootstrap = {
    startup-x86
    PATH=/proc/boot procnto-smp-instr
}

[+script] .startup = {
    display_msg "BootGraph demo #1"
    procmgr_symlink /proc/boot/ldqnx-64.so.2 /usr/lib/ldqnx-64.so.2
    devc-con -n2 &
    waitfor /dev/con1 3.0
    reopen /dev/con1
    slogger2 &
    waitfor /dev/slog 2.0
    [+session] PATH=/proc/boot ksh &
}

[+script] .diagnostics = {
    display_msg "Diagnostics scheduled"
}

# Ordinary inline data is not a startup script.
/etc/bootgraph-note = {
    This is an original example for static analysis.
}
`;
  const candidate = baseline
    .replace('waitfor /dev/con1 3.0', 'waitfor /dev/con1 1.0')
    .replace('    slogger2 &', '    slogger2')
    .replace('    waitfor /dev/slog 2.0\n', '')
    .replace('    display_msg "Diagnostics scheduled"', '    display_msg "Diagnostics scheduled"\n    display_msg "Review the foreground logger"');
  const examples = { baseline, candidate };
  if (typeof module !== 'undefined' && module.exports) module.exports = examples;
  else root.BootGraphExamples = examples;
})(globalThis);
