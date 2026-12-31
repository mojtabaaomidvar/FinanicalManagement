import { Children, cloneElement, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";

type FlowProps = { children?: ReactNode; className?: string };
function nodes(children: ReactNode): ReactNode[] {
  return Children.toArray(children).flatMap(child => isValidElement<FlowProps>(child) && child.type === Fragment
    ? nodes(child.props.children) : [child]);
}

/** Existing form controls remain in the same form/fieldset. Only layout slots change.
 * No DOM reparenting, duplicate forms, generated form IDs or disabled-state inference.
 */
export function modalLayout(children: ReactNode): ReactNode {
  const items = nodes(children);
  const form = items.length === 1 && isValidElement<FlowProps>(items[0])
    && ["form", "fieldset"].includes(items[0].type as string) ? items[0] : null;
  if (form) return cloneElement(form as ReactElement<FlowProps>, {
    className: `${form.props.className ?? ""} modal-form-layout`,
    children: modalLayout(form.props.children),
  });
  const action = (node: ReactNode) => isValidElement<FlowProps>(node)
    && (node.type === "footer" || node.type === "button"
      || /(?:^|\s)(?:modal-actions|task-form-actions|connection-note)(?:\s|$)/.test(node.props.className ?? ""));
  let end = items.length;
  while (end > 0 && action(items[end - 1])) end--;
  const header = isValidElement(items[0]) && items[0].type === "header" ? items.shift() : null;
  if (header) end--;
  const content = items.slice(0, end), footer = items.slice(end);
  return <>
    {header}
    <div className="modal-layout-body" data-modal-scroll>{content}</div>
    {footer.length ? <div className="modal-layout-footer">{footer}</div> : null}
  </>;
}
