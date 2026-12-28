import { Link } from "wouter";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-black text-white flex items-center justify-center p-6">
      <div className="max-w-sm text-center space-y-3">
        <h1 className="text-xl font-semibold">This page does not exist.</h1>
        <Link href="/" className="inline-block rounded-lg bg-white text-black px-4 py-2 text-sm font-medium">
          Back home
        </Link>
      </div>
    </div>
  );
}
