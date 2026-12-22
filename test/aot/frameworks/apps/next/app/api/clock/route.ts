export const dynamic = "force-dynamic";

// As the server starts, next lays a Date of its own over the built-in one and stores it under Date.prototype.constructor too. Its `now` is a bound function.
export function GET() {
  return Response.json({ now: Date.now.name, named: new Date(0).constructor === Date, made: new Date(5).getTime() });
}
