import { Injectable } from "@nestjs/common";

@Injectable()
export class SpikeInnerService {
  value(): string {
    return "inner-value";
  }
}
