import { useEffect, useReducer } from "react";
import {
  initialUpdatePromptState,
  reduceUpdatePrompt,
  shouldShowUpdatePrompt,
} from "./updatePrompt";

export function useUpdatePrompt(updateReady: boolean) {
  const [state, dispatch] = useReducer(reduceUpdatePrompt, initialUpdatePromptState);
  useEffect(() => {
    dispatch({ type: "ready", ready: updateReady });
  }, [updateReady]);
  return {
    open: shouldShowUpdatePrompt(updateReady, state),
    dismiss: () => dispatch({ type: "dismiss" }),
  };
}
