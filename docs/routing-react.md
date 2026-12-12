# React route ownership

Provide one stable navigation to `RouterProvider` for each application root or server request. Start or hydrate the initial navigation before rendering. The default root renders the primary outlet. A layout renders `RouterOutlet` for its primary child and `RouterOutlet name="inspector"` for its local inspector. The nearest rendered route determines the outlet owner, so independent layouts can use the same name.

Use `useRoute()` inside a matched component for its committed match, data and injector. A mounted route leases its own services and ancestors across compatible updates. Its injector supplies React's `useInject`. Place a React Suspense boundary around an outlet whose matched renderer uses `loadComponent`. Headless recognition loads child definitions separately.

Build canonical link URLs with the typed matcher's `href` or `outletHref` and pass the string to `RouterLink`. Its anchor is available to keyboard users, SSR and new-tab navigation. A normal click runs the guarded transition. A denied transition leaves the committed URL, owners and form controls intact. An application can display the result through `onResult`.

The invoice fixture combines these paths. Its route owns the form service and consults the committed form's dirty signal before leaving. In Chrome, opening and closing the named inspector retains the current customer. An attempted exit keeps the same DOM input and draft. Successful submission accepts the revision, after which the same link reaches the invoice list.

After a React commit the provider checks mounted outlets by owner trail and local name. A missing active branch reports `missing-router-outlet` and a second live placement reports `duplicate-router-outlet`. A conditional layout can recover on the next commit. Empty and whitespace-only names are invalid. Omit the name for a primary outlet. These checks run after mounting, including hydration. A server render alone cannot observe live placements.

`bun run test:forms` exercises repeated placement changes under Strict Mode and a production invoice bundle that uses only DI, signals and forms. The browser control rejects history writes and history event subscriptions. The bundle check rejects router modules, extra assets, imports and generated route manifests.
