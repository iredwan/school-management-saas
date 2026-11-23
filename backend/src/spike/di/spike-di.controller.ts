import { Controller, Get, Query } from "@nestjs/common";
import { SpikeDiService } from "./spike-di.service.js";

@Controller("spike/di")
export class SpikeDiController {
  constructor(private readonly spikeDiService: SpikeDiService) {}

  @Get()
  greet(@Query("name") name: string): { message: string } {
    return { message: this.spikeDiService.hello(name ?? "world") };
  }
}
