package de.recipes.app;

import androidx.core.content.FileProvider;

// Keep the app's share authority distinct from the PDF generator's provider.
public final class RecipeFileProvider extends FileProvider {}
