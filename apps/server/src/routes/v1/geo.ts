import { Router } from "express";

import { allowVisitors } from "../../middleware/auth";
import { geoController } from "../../controllers/geo-controller";

export const geoRouter = Router();

geoRouter.get("/choropleth", allowVisitors, geoController.getChoropleth);
geoRouter.get("/boundaries", allowVisitors, geoController.getBoundaries);
geoRouter.get("/periods", allowVisitors, geoController.getPeriods);
