/** JavaScript's own names, so rules do not take `undefined` or `Math` for something nobody defined. */
const NAMES = `AggregateError Array ArrayBuffer AsyncDisposableStack Atomics BigInt BigInt64Array BigUint64Array Boolean DataView
  Date DisposableStack Error EvalError FinalizationRegistry Float16Array Float32Array Float64Array Function Infinity
  Int16Array Int32Array Int8Array Intl Iterator JSON Map Math NaN Number Object Promise Proxy RangeError ReferenceError
  Reflect RegExp Set SharedArrayBuffer String SuppressedError Symbol SyntaxError TypeError URIError Uint16Array
  Uint32Array Uint8Array Uint8ClampedArray WeakMap WeakRef WeakSet constructor decodeURI decodeURIComponent encodeURI
  encodeURIComponent escape eval globalThis hasOwnProperty isFinite isNaN isPrototypeOf parseFloat parseInt
  propertyIsEnumerable toLocaleString toString undefined unescape valueOf`.split(/\s+/);

/** Names of Vue that Nuxt lets a component use without an import; rules about refs follow them. */
const VUE_NAMES = `computed customRef defineAsyncComponent defineComponent effectScope h inject nextTick onBeforeMount
  onBeforeUnmount onBeforeUpdate onMounted onUnmounted onUpdated provide reactive readonly ref shallowReactive
  shallowReadonly shallowRef toRaw toRef toRefs toValue triggerRef unref useAttrs useId useModel useSlots useTemplateRef
  watch watchEffect watchPostEffect watchSyncEffect`.split(/\s+/);

/** Declares the names in the global scope and gives them the uses that no variable claimed. */
export function addGlobals({ scopes: [scope] }) {
  const { set, variables } = scope;
  for (const name of [...NAMES, ...VUE_NAMES]) {
    if (!set.has(name)) {
      const variable = { name, scope, identifiers: [], defs: [], references: [], writeable: false, eslintImplicitGlobalSetting: "readonly" };
      set.set(name, variable);
      variables.push(variable);
    }
  }
  const unclaimed = [];
  for (const reference of scope.through) {
    const variable = set.get(reference.identifier.name);
    if (variable) {
      reference.resolved ??= variable;
      variable.references.push(reference);
    } else {
      unclaimed.push(reference);
    }
  }
  scope.through.splice(0, scope.through.length, ...unclaimed);
}
