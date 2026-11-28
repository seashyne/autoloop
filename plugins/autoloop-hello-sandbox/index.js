/**
 * Example plugin: a *sandbox* plugin.
 *
 * The code below is shipped to the Coral sandbox (a MicroVM on /dev/kvm by
 * default) and evaluated there. It cannot touch the host: no filesystem, no
 * network, no Node API — only the items handed to it and its parameters.
 *
 * Contract:
 *   items   — the items of the first input, as plain objects
 *   context — { params, now }
 *   returns — an array of plain objects (the new items)
 */
export default function (items, context) {
  const suffix = context.params.suffix ?? '!';
  const loud = context.params.loud !== false;

  return items.map((item) => {
    const name = String(item.name ?? 'world');
    const shouted = loud ? `${name} ${name} ${name}` : name;
    return {
      ...item,
      shouted: `${shouted.toUpperCase()}${suffix}`,
      shoutedAt: context.now,
    };
  });
}
