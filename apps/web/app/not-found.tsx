import Link from "next/link";
import DashboardLayout from "./(dashboard)/layout";

/** Unknown URLs: the normal menu and one way back, instead of the bare framework 404. */
export default function NotFound() {
  return (
    <DashboardLayout>
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="font-serif text-4xl font-light tracking-tight text-foreground">
          Page not found
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">The link may be old or mistyped.</p>
        <Link
          href="/"
          className="mt-6 inline-flex rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground"
        >
          Back to the overview
        </Link>
      </div>
    </DashboardLayout>
  );
}
