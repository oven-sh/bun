"use dough";
import { addressesOf } from "node:io/names";
import { servers } from "./dns-lookup.ts";

servers.ask = addressesOf;
