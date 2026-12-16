import { Suspense } from "react";
import { StoreTopBar } from "./store-top-bar";

/** Every store page gets the same top bar: where am I, where can I go, and is the shop in sync. */
export default function StoreLayout({ children, params }: LayoutProps<"/stores/[storeId]">) {
  return (
    <>
      {/* params is request data: under Cache Components it is read behind Suspense. */}
      <Suspense fallback={<div className="h-14 border-b border-line bg-surface" aria-hidden="true" />}>
        <StoreTopBar params={params} />
      </Suspense>
      {children}
    </>
  );
}
