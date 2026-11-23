import { Body, Controller, HttpCode, HttpStatus, Post } from "@nestjs/common";
import { sampleEchoSchema, type SampleEchoDto } from "@sms/contracts";

@Controller("spike")
export class EchoController {
  @Post("echo")
  @HttpCode(HttpStatus.OK)
  echo(@Body({ schema: sampleEchoSchema }) body: SampleEchoDto): SampleEchoDto {
    return body;
  }
}
