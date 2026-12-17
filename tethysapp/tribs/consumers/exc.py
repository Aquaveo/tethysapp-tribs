class LinkedDatasetError(Exception):
    def __init__(self, message, dataset):
        super().__init__(message, dataset)
        self.message = message
        self.dataset = dataset

    def __str__(self):
        return repr(self.message)


class ReportedError(Exception):
    """An action failed after its handler told the browser what went wrong.

    The action handler logs it, with the exception it was raised from, but sends no error message of its own: the
    browser would show the same failure twice.
    """


class UserError(ValueError):
    """An action failed for a reason the user can act on; its message is written for them and is shown as it is.

    Any other exception is technical: the action handler logs it and shows the user a general message instead.
    It is a ValueError so that code catching ValueError still catches it.
    """
