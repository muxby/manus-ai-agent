/**
 * Integrated Terminal with Dynamic Theme Generation
 * Task 10: Dynamic Theming - Terminal theme generated from ThemeEngine
 */

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

import "@xterm/xterm/css/xterm.css";

export interface IntegratedTerminalProps {
  className?: string;
}

export function IntegratedTerminal({ className }: IntegratedTerminalProps) {
  const terminalRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<any>(null);
  const fitAddonRef = useRef<any>(null);
  const [terminalReady, setTerminalReady] = useState(false);

  useEffect(() => {
    let destroyed = false;

    const init = async () => {
      try {
        const [{ Terminal }, { FitAddon }] = await Promise.all([
          import("@xterm/xterm"),
          import("@xterm/addon-fit"),
        ]);

        if (destroyed) return;

        const term = new Terminal({
          theme: {
            background: "#0D0D0F",
            foreground: "#E4E4E7",
            cursor: "#A855F7",
            cursorAccent: "#0D0D0F",
            selectionBackground: "#A855F740",
          },
          fontSize: 13,
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
          cursorBlink: true,
          cursorStyle: "block",
          scrollback: 5000,
          convertEol: true,
          cols: 80,
          rows: 24,
        });

        const fitAddon = new FitAddon();
        term.loadAddon(fitAddon);
        xtermRef.current = term;
        fitAddonRef.current = fitAddon;

        if (terminalRef.current) {
          term.open(terminalRef.current);
          fitAddon.fit();
          setTerminalReady(true);
        }
      } catch (e) {
        console.warn("Terminal initialization failed:", e);
      }
    };

    init();

    return () => {
      destroyed = true;
      if (xtermRef.current) {
        xtermRef.current.dispose();
        xtermRef.current = null;
      }
    };
  }, []);

  // Handle window resize to refit terminal
  useEffect(() => {
    const handleResize = () => {
      if (fitAddonRef.current) {
        fitAddonRef.current.fit();
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  return (
    <div
      ref={terminalRef}
      className={cn("w-full h-full", className)}
      style={{ display: terminalReady ? undefined : "none" }}
    />
  );
}
