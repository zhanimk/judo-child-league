import { CurrentUser } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.types.js';
import { Controller, Get, Post, Param, Body, ParseUUIDPipe } from '@nestjs/common';
import { TournamentsService } from './tournaments.service.js';
import {
  TournamentDetailsDto,
  CategoryNameDto,
  DeleteEmptyCategoryDto,
  RebuildCategoryDto,
  RebuildCategoryImpactDto,
  DeleteTournamentDto,
  TournamentInformationDto,
  AdministrationCommandDto,
  CreateTournamentDto,
  CreateCategoryDto,
  CreateEntryDto,
} from './dto.js';
@Controller('tournaments')
export class TournamentsController {
  constructor(private readonly service: TournamentsService) {}
  @Post(':id/delete') deleteTournament(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeleteTournamentDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.deleteTournament(id, dto, user);
  }
  @Post(':id/rebuild-category-impact') rebuildImpact(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RebuildCategoryImpactDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.rebuildImpact(id, dto, user);
  }
  @Post(':id/rebuild-category') rebuildCategory(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RebuildCategoryDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.rebuildCategory(id, dto, user);
  }
  @Post(':id/delete-empty-category') deleteEmptyCategory(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeleteEmptyCategoryDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.deleteEmptyCategory(id, dto, user);
  }
  @Post(':id/details') details(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TournamentDetailsDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.details(id, dto, user);
  }
  @Post(':id/category-name') categoryName(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CategoryNameDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.categoryName(id, dto, user);
  }
  @Post(':id/archive') archive(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdministrationCommandDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.archive(id, dto, user, true);
  }
  @Post(':id/restore') restore(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdministrationCommandDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.archive(id, dto, user, false);
  }
  @Get() list(@CurrentUser() user: Principal) {
    return this.service.list(user);
  }
  @Get(':id') get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: Principal) {
    return this.service.get(id, user);
  }
  @Get(':id/information') information(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: Principal,
  ) {
    return this.service.information(id, user);
  }
  @Post(':id/information') saveInformation(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TournamentInformationDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.saveInformation(id, dto, user);
  }
  @Post(':id/publish') publish(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdministrationCommandDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.publish(id, dto, user);
  }
  @Post(':id/schedule') schedule(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdministrationCommandDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.schedule(id, dto, user);
  }
  @Post(':id/start') start(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdministrationCommandDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.start(id, dto, user);
  }
  @Post() create(@Body() dto: CreateTournamentDto, @CurrentUser() user: Principal) {
    return this.service.create(dto, user);
  }
  @Post(':id/categories') category(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateCategoryDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.category(id, dto, user);
  }
  @Post(':id/categories/:categoryId/entries') entry(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('categoryId', ParseUUIDPipe) categoryId: string,
    @Body() dto: CreateEntryDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.entry(id, categoryId, dto, user);
  }
}
