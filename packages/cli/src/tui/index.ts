import React from "react";
import { render } from "ink";
import { App } from "./App.js";

export interface TuiHandle {
  cleanup(): void;
}

export function launchTui(wsUrl: string): TuiHandle {
  const { unmount } = render(React.createElement(App, { wsUrl }));
  return { cleanup: unmount };
}
