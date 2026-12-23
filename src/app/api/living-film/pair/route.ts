import { productionDesktopHandlers } from "../../../../server/living-film-desktop";
export const runtime="nodejs";
export async function POST(request:Request){return productionDesktopHandlers().browser(request);}
