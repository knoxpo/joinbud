import type { FormActions, FormNode, ValidationOptions, ValidationResult } from '@joinbud/forms';
import { type FieldBinding, useField } from '@joinbud/forms/react';
import { useSignalValue } from '@joinbud/react';
import { RouterProvider } from '@joinbud/react/router';
import type {
  NavigateOptions,
  Navigation,
  NavigationResult,
  RouteDefinition,
  RouteTarget,
} from '@joinbud/router';
import type { ReactNode } from 'react';

export {
  InjectionProvider,
  useInject,
  useSignal,
  useSignalEffect,
  useSignalValue,
} from '@joinbud/react';
export { RouterOutlet, useRoute } from '@joinbud/react/router';

/**
 * Props of {@link NativeRouterProvider}.
 * @typeParam Routes - The navigation's static route declarations.
 */
export interface NativeRouterProviderProps<Routes extends readonly RouteDefinition[]> {
  /** Navigation that owns the route scopes. Remount the provider to use a different one. */
  navigation: Navigation<Routes>;
  /** Root layout, usually containing a `RouterOutlet`. */
  children?: ReactNode;
}

/**
 * Render the application's route scopes with focus and scroll owned by the native host. It wraps
 * the router provider of `@joinbud/react/router` and turns its focus management off.
 * @typeParam Routes - The navigation's static route declarations.
 * @param props - Navigation and optional root layout.
 * @returns The application's rendering context.
 */
export function NativeRouterProvider<Routes extends readonly RouteDefinition[]>(
  props: NativeRouterProviderProps<Routes>,
): ReactNode {
  const { navigation, children } = props;
  return (
    <RouterProvider navigation={navigation} focus={false}>
      {children}
    </RouterProvider>
  );
}

interface NativeActionProps {
  /** Button label. */
  children?: ReactNode;
  /** Style classes passed to the native button. */
  className?: string;
  /** Prevent clicks. */
  disabled?: boolean;
}

/**
 * Props of {@link NativeRouteButton}.
 * @typeParam Routes - The navigation's static route declarations.
 */
export interface NativeRouteButtonProps<Routes extends readonly RouteDefinition[]>
  extends NativeActionProps {
  /** Navigation that receives the request. */
  navigation: Navigation<Routes>;
  /** Destination: a typed route target or a URL. */
  target: RouteTarget<Routes> | string;
  /** History and other options passed to `navigation.navigate`. */
  options?: NavigateOptions;
  /** Receives the settled navigation result, including a guard's refusal or a redirect. */
  onResult?: (result: NavigationResult<Routes>) => void | Promise<void>;
}

/**
 * Request navigation from a native click and expose the SDK's guard or redirect outcome.
 * @typeParam Routes - The navigation's static route declarations.
 * @param props - Navigation, destination, optional result callback and button props.
 * @returns A native button.
 */
export function NativeRouteButton<Routes extends readonly RouteDefinition[]>(
  props: NativeRouteButtonProps<Routes>,
): ReactNode {
  const { navigation, target, options, onResult, ...button } = props;
  return (
    <button
      {...button}
      type="button"
      onClick={async () => {
        const result = await navigation.navigate(target, options);
        await onResult?.(result);
      }}
    />
  );
}

/**
 * Bind an owned form field to native controls with explicit value and touch events. It reads the
 * same binding as `useField` from `@joinbud/forms/react` and renames the DOM attributes to plain
 * flags.
 * @typeParam T - Value edited by the control.
 * @param node - Live field to bind.
 * @returns The field's value, state flags, messages and operations.
 */
export function useNativeField<T>(node: FormNode<T>): {
  /** Snapshot re-read by React when this node changes. */
  value: T;
  /** The field accepts no input. */
  disabled: boolean;
  /** Leave the control out of the view while the form keeps its value. */
  hidden: boolean;
  /** The value may be read and not edited. */
  readOnly: boolean;
  /** The field has a blocking validation issue. */
  invalid: boolean;
  /** Messages attached to this field, in validation order. */
  messages: readonly string[];
  /** Apply a user edit when the node remains live and editable. */
  write: (value: T) => void;
  /** Attach an editor whose transient draft can block submission. */
  registerDraft: FieldBinding<T>['registerDraft'];
  /** Record a user visit. Call it when the control loses focus. */
  touch: () => void;
} {
  const { value, control, messages, write, registerDraft } = useField(node);
  return {
    value,
    disabled: control.disabled,
    hidden: control.hidden,
    readOnly: control['aria-readonly'],
    invalid: control['aria-invalid'],
    messages,
    write,
    registerDraft,
    touch: control.onBlur,
  };
}

/**
 * Props of {@link NativeSubmitButton}.
 * @typeParam Output - Validated value passed to `save`.
 */
export interface NativeSubmitButtonProps<Output> extends NativeActionProps {
  /** Form model to submit. */
  form: Pick<FormActions<Output>, 'submit' | 'submitting'>;
  /** Receives the validated value. Passed to `form.submit`. */
  save: (value: Output) => unknown;
  /** Validation options passed to `form.submit`. */
  options?: ValidationOptions;
  /** Receives the result of the submission, valid or not. */
  onResult?: (result: ValidationResult<Output>) => void | Promise<void>;
}

/**
 * Submit the model's validated revision from a native click. The button is also disabled while
 * a submission is in progress.
 * @typeParam Output - Validated value passed to `save`.
 * @param props - Form, save callback, optional result callback and button props.
 * @returns A native button.
 */
export function NativeSubmitButton<Output>(props: NativeSubmitButtonProps<Output>): ReactNode {
  const { form, save, options, onResult, disabled, ...button } = props;
  const submitting = useSignalValue(form.submitting);
  return (
    <button
      {...button}
      type="button"
      disabled={disabled || submitting}
      onClick={async () => {
        const result = await form.submit(save, options);
        await onResult?.(result);
      }}
    />
  );
}
