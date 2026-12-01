import { Module } from '@nestjs/common';
import { CategoriesController } from './categories.controller';
import { CategoriesService } from './categories.service';
import { CategorisingController } from './categorising.controller';
import { Categorising } from './guessing/categorising';
import { CategoryGuesser } from './guessing/category-guesser';
import { OffsetEnding } from './guessing/offset-ending';

@Module({
  controllers: [CategoriesController, CategorisingController],
  providers: [CategoriesService, CategoryGuesser, Categorising, OffsetEnding],
  exports: [CategoryGuesser, Categorising, OffsetEnding],
})
export class CategoriesModule {}
